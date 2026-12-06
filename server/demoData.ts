// 20 days of demo data for the Amicable restaurant, generated in code (Vercel reseeds the demo on
// every cold start, so nothing can come from a file).
//
//   • Deterministic: one fixed-seed generator, so every instance and every cold start on the
//     same day produces the same data (and Amicable's answers stay consistent).
//   • Relative: the 20 days end today (in the business's time zone), plus the coming week.
//   • Obviously fake: phones are 555-01xx numbers, emails are @example.com. The only real
//     contact details are the owner's, and only if DEMO_OWNER_EMAIL / DEMO_OWNER_PHONE are set.
//   • Fast: past orders (the bulk of it) are written with plain SQL in one transaction; the
//     smaller things go through the real services.
import { setSetting, tx, type DB } from "./db";
import type { Services } from "./services";
import { MIN, DEFAULT_SCHED_CONFIG, prepMinutes } from "../shared/scheduler";
import { PIZZA_STARTER_MENU, type Menu, type MenuItem, type Size } from "../shared/menu";
import { expandUnits, priceCart, type CartLineInput } from "../shared/pricing";
import { addDays, zonedToEpoch } from "../shared/time";
import { createHash } from "node:crypto";

/** Bump when the generated demo changes: a saved copy of an older demo is then ignored. */
export const DEMO_SEED_TAG = "demo-2026-12-06.1";
export const HISTORY_DAYS = 20;

// ---------- deterministic randomness ----------
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join("");
  return {
    next,
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    between: (lo: number, hi: number) => lo + next() * (hi - lo),
    chance: (p: number) => next() < p,
    /** A random UUID (v4 format) from this generator. */
    uuid: () => { const h = hex(32); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${"89ab"[Math.floor(next() * 4)]}${h.slice(17, 20)}-${h.slice(20)}`; },
    token: () => hex(36),
  };
}
type Rng = ReturnType<typeof generator>;

// ---------- the menu: the starter menu plus pastas, salads, wings, desserts, drinks, December specials ----------
const EXTRA_TOPPINGS = [
  { id: "prosciutto", label: "Prosciutto", aliases: [] },
  { id: "fig_jam", label: "Fig jam", aliases: ["fig", "figs"] },
];
const EXTRA_ITEMS: MenuItem[] = [
  { kind: "pizza", id: "holiday_fig", name: "Holiday Fig & Prosciutto (seasonal)", description: "December special: fig jam, prosciutto, ricotta, mozzarella, arugula.", priceCents: { small: 1450, medium: 1800, large: 2250, xlarge: 2650 }, defaultToppings: ["fig_jam", "prosciutto", "ricotta"], aliases: ["fig pizza", "holiday pizza", "fig and prosciutto"] },
  { kind: "pizza", id: "grandma", name: "Grandma Pie", description: "Thin square pie, crushed tomatoes, garlic, fresh mozzarella, basil.", priceCents: { small: 1250, medium: 1550, large: 1900, xlarge: 2200 }, defaultToppings: ["basil"], aliases: ["grandma", "square pie"] },
  { kind: "side", id: "garlic_parm_wings", name: "Garlic Parmesan Wings (10)", description: "Oven-baked, tossed in garlic butter and parmesan.", priceCents: 1499, prepMin: 1.5, bakeMin: 14, aliases: ["garlic parm wings", "parm wings"], available: false },
  { kind: "side", id: "boneless_bites", name: "Boneless Chicken Bites", description: "Crispy chicken bites, choice of buffalo or BBQ.", priceCents: 1099, prepMin: 1.5, bakeMin: 10, aliases: ["boneless", "chicken bites", "boneless wings"] },
  { kind: "side", id: "garden_salad", name: "Garden Salad", description: "Mixed greens, tomatoes, cucumbers, red onion, house vinaigrette.", priceCents: 799, prepMin: 2, bakeMin: 0, aliases: ["house salad", "garden"] },
  { kind: "side", id: "caprese_salad", name: "Caprese Salad", description: "Fresh mozzarella, tomatoes, basil, balsamic glaze.", priceCents: 1099, prepMin: 2, bakeMin: 0, aliases: ["caprese"] },
  { kind: "side", id: "antipasto_salad", name: "Antipasto Salad", description: "Salami, provolone, olives, peppers over romaine.", priceCents: 1249, prepMin: 3, bakeMin: 0, aliases: ["antipasto"], available: false },
  { kind: "side", id: "baked_ziti", name: "Baked Ziti", description: "Ziti, ricotta, marinara and mozzarella, baked to order.", priceCents: 1399, prepMin: 2, bakeMin: 12, aliases: ["ziti"] },
  { kind: "side", id: "penne_vodka", name: "Penne alla Vodka", description: "Penne in a creamy tomato-vodka sauce.", priceCents: 1499, prepMin: 6, bakeMin: 0, aliases: ["vodka pasta", "penne vodka", "vodka sauce"] },
  { kind: "side", id: "spaghetti_meatballs", name: "Spaghetti & Meatballs", description: "Three house meatballs, marinara, parmesan.", priceCents: 1599, prepMin: 6, bakeMin: 0, aliases: ["spaghetti", "meatballs"] },
  { kind: "dessert", id: "tiramisu", name: "Tiramisu", description: "Espresso-soaked ladyfingers, mascarpone, cocoa.", priceCents: 699, prepMin: 0.5, bakeMin: 0, aliases: ["tiramisu"] },
  { kind: "dessert", id: "eggnog_tiramisu", name: "Eggnog Tiramisu (seasonal)", description: "December special: tiramisu with eggnog mascarpone and nutmeg.", priceCents: 799, prepMin: 0.5, bakeMin: 0, aliases: ["eggnog", "holiday tiramisu"] },
  { kind: "dessert", id: "zeppole", name: "Zeppole (6)", description: "Fried dough, powdered sugar.", priceCents: 599, prepMin: 4, bakeMin: 0, aliases: ["zeppoles", "zeppolis"] },
  { kind: "drink", id: "iced_tea", name: "Iced Tea", description: "Fresh-brewed, sweet or unsweet.", priceCents: 299, prepMin: 0, bakeMin: 0, aliases: ["tea"] },
  { kind: "drink", id: "sparkling_water", name: "Sparkling Water", description: "San Pellegrino, 500 ml.", priceCents: 299, prepMin: 0, bakeMin: 0, aliases: ["pellegrino", "seltzer"] },
];
export function demoMenu(restaurant: string): Menu {
  return { ...PIZZA_STARTER_MENU, restaurant, toppings: [...PIZZA_STARTER_MENU.toppings, ...EXTRA_TOPPINGS], items: [...PIZZA_STARTER_MENU.items, ...EXTRA_ITEMS] };
}
/** The December specials started this many days ago. */
const SEASONAL_SINCE = 9;

// ---------- people ----------
const FIRST = ["Maria", "Tony", "Jess", "Priya", "Marcus", "Dana", "Luis", "Kim", "Owen", "Aisha", "Ben", "Sofia", "Raj", "Elena", "Chris", "Nina", "Sam", "Grace", "Theo", "Hannah", "Victor", "Lena", "Omar", "Julia", "Andre", "Mei", "Patrick", "Rosa", "Darius", "Claire", "Felix", "Imani", "Gabe", "Noor", "Wes", "Talia", "Hugo", "Yara", "Cole", "Paige"];
const LAST = ["Alvarez", "Brennan", "Chen", "D'Amico", "Ellison", "Fischer", "Gallo", "Hughes", "Iyer", "Jacobs", "Kowalski", "Lopez", "Morales", "Nguyen", "O'Neill", "Petrov", "Quinn", "Russo", "Santos", "Thompson", "Underwood", "Vasquez", "Whitaker", "Xu", "Young", "Zimmer", "Bianchi", "Okafor", "Hart", "Duarte"];
const AREAS = ["856", "609", "201", "732", "973"];

interface Regular { name: string; notes: string; tags: string[]; days: number[]; meal: "lunch" | "dinner"; cart: CartLineInput[]; perWeek: number; email: boolean }
/** 20 regulars: when they come in, what they get, and what the staff know about them. */
const REGULARS: Regular[] = [
  { name: "Owen Hart", notes: "Always asks for extra crispy. 50th order on Nov 28: gave him a free cannoli.", tags: ["regular", "loyalty-50"], days: [5], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "pepperoni", size: "large", crust: "thin", quantity: 1, notes: "extra crispy" }, { itemId: "garlic_knots", quantity: 1 }] },
  { name: "Maria Gallo", notes: "Allergic to tree nuts: no pesto, check desserts. Orders for her office on Tuesdays.", tags: ["regular", "allergy"], days: [2], meal: "lunch", perWeek: 1, email: true, cart: [{ itemId: "cheese", size: "xlarge", quantity: 2 }, { itemId: "caesar_salad", quantity: 2 }] },
  { name: "Ben Kowalski", notes: "Likes his pie well done. Pays cash.", tags: ["regular"], days: [3, 6], meal: "dinner", perWeek: 2, email: false, cart: [{ itemId: "meat_lovers", size: "large", quantity: 1, notes: "well done" }, { itemId: "soda_2l", quantity: 1 }] },
  { name: "Ben Okafor", notes: "Gluten-free crust, small. Celiac: reminded him it's a shared kitchen.", tags: ["regular", "gluten-free"], days: [1, 4], meal: "dinner", perWeek: 2, email: true, cart: [{ itemId: "margherita", size: "small", crust: "gluten_free", quantity: 1 }, { itemId: "garden_salad", quantity: 1 }] },
  { name: "Priya Iyer", notes: "Vegetarian. Family of four, Friday pizza night.", tags: ["regular", "vegetarian"], days: [5], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "veggie", size: "large", quantity: 1 }, { itemId: "margherita", size: "large", quantity: 1 }, { itemId: "zeppole", quantity: 1 }] },
  { name: "Tony Russo", notes: "Coach of the Northside Little League. 100th order Dec 1!", tags: ["regular", "loyalty-100"], days: [6], meal: "lunch", perWeek: 1, email: true, cart: [{ itemId: "cheese", size: "xlarge", quantity: 3 }, { itemId: "wings", quantity: 2 }] },
  { name: "Dana Whitaker", notes: "Allergic to nuts. Prefers pickup at the side door.", tags: ["regular", "allergy"], days: [1, 3], meal: "lunch", perWeek: 2, email: false, cart: [{ itemId: "penne_vodka", quantity: 1 }, { itemId: "iced_tea", quantity: 1 }] },
  { name: "Luis Morales", notes: "Night-shift nurse; orders right at opening.", tags: ["regular"], days: [2, 4, 0], meal: "lunch", perWeek: 2, email: false, cart: [{ itemId: "bbq_chicken", size: "medium", quantity: 1 }, { itemId: "soda_can", quantity: 1 }] },
  { name: "Grace Chen", notes: "Asks for light cheese.", tags: ["regular"], days: [4], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "white", size: "large", quantity: 1, notes: "light cheese" }, { itemId: "caprese_salad", quantity: 1 }] },
  { name: "Marcus Thompson", notes: "Big wings fan. Always buffalo, extra blue cheese.", tags: ["regular"], days: [0, 6], meal: "dinner", perWeek: 2, email: false, cart: [{ itemId: "wings", quantity: 2, notes: "buffalo, extra blue cheese" }, { itemId: "pepperoni", size: "large", quantity: 1 }] },
  { name: "Sofia Santos", notes: "Birthday is Dec 14: offer a free dessert.", tags: ["regular"], days: [5], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "supreme", size: "large", quantity: 1 }, { itemId: "tiramisu", quantity: 2 }] },
  { name: "Raj Petrov", notes: "Works at the hardware store next door; lunch most weekdays.", tags: ["regular"], days: [1, 2, 3, 4], meal: "lunch", perWeek: 3, email: false, cart: [{ itemId: "spaghetti_meatballs", quantity: 1 }] },
  { name: "Elena D'Amico", notes: "Always asks for extra crispy, cut in squares.", tags: ["regular"], days: [6], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "grandma", size: "large", quantity: 1, notes: "extra crispy, square cut" }, { itemId: "baked_ziti", quantity: 1 }] },
  { name: "Chris Hughes", notes: "No onions (allergy).", tags: ["regular", "allergy"], days: [3], meal: "dinner", perWeek: 1, email: false, cart: [{ itemId: "pepperoni", size: "large", extraToppings: ["sausage"], quantity: 1, notes: "no onions" }] },
  { name: "Nina Lopez", notes: "Teacher at Hillside Elementary; set up the PTA catering.", tags: ["regular"], days: [2, 5], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "cheese", size: "large", quantity: 1 }, { itemId: "garlic_knots", quantity: 1 }] },
  { name: "Aisha Ellison", notes: "Orders for her book club the first Thursday of the month.", tags: ["regular"], days: [4], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "margherita", size: "xlarge", quantity: 2 }, { itemId: "cannoli", quantity: 6 }] },
  { name: "Victor Quinn", notes: "Retired; slow-day regular, chats with the counter.", tags: ["regular"], days: [1], meal: "lunch", perWeek: 1, email: false, cart: [{ itemId: "cheese", size: "small", quantity: 1 }, { itemId: "soda_can", quantity: 1 }] },
  { name: "Julia Fischer", notes: "Dairy-free: cheeseless veggie, no ricotta.", tags: ["regular", "allergy"], days: [0], meal: "dinner", perWeek: 1, email: true, cart: [{ itemId: "veggie", size: "medium", quantity: 1, notes: "no cheese" }] },
  { name: "Omar Santos", notes: "College kid; late-night order after practice.", tags: ["regular"], days: [5, 6], meal: "dinner", perWeek: 2, email: false, cart: [{ itemId: "pepperoni", size: "xlarge", quantity: 1 }, { itemId: "boneless_bites", quantity: 1 }] },
  { name: "Claire Brennan", notes: "75th order on Dec 3. Loves the seasonal fig pie.", tags: ["regular", "loyalty-75"], days: [3, 6], meal: "dinner", perWeek: 2, email: true, cart: [{ itemId: "holiday_fig", size: "medium", quantity: 1 }, { itemId: "eggnog_tiramisu", quantity: 1 }] },
];

// ---------- order mixes ----------
const PIZZA_MIX = ["cheese", "cheese", "pepperoni", "pepperoni", "pepperoni", "margherita", "supreme", "meat_lovers", "veggie", "bbq_chicken", "white", "grandma"];
const LUNCH_SIDES = ["caesar_salad", "garden_salad", "caprese_salad", "soda_can", "iced_tea", "sparkling_water", "garlic_knots"];
const DINNER_SIDES = ["garlic_knots", "garlic_knots", "wings", "wings", "boneless_bites", "caesar_salad", "soda_2l", "soda_2l", "baked_ziti"];
const PASTAS = ["baked_ziti", "penne_vodka", "spaghetti_meatballs"];
const DESSERTS = ["cannoli", "cannoli", "tiramisu", "zeppole"];
const EXTRAS = ["mushrooms", "sausage", "onions", "green_peppers", "jalapenos", "extra_cheese", "bacon", "black_olives"];

function cartFor(r: Rng, meal: "lunch" | "dinner", seasonal: boolean): CartLineInput[] {
  const lines: CartLineInput[] = [];
  const pizzaPool = seasonal ? [...PIZZA_MIX, "holiday_fig", "holiday_fig"] : PIZZA_MIX;
  if (meal === "lunch") {
    if (r.chance(0.3)) lines.push({ itemId: r.pick(PASTAS), quantity: 1 });
    else lines.push({ itemId: r.pick(pizzaPool), size: r.pick(["small", "medium", "medium", "large"] as Size[]), quantity: 1, extraToppings: r.chance(0.25) ? [r.pick(EXTRAS)] : [] });
    if (r.chance(0.55)) lines.push({ itemId: r.pick(LUNCH_SIDES), quantity: 1 });
  } else {
    const pies = r.chance(0.45) ? 1 : r.chance(0.7) ? 2 : 3;
    for (let i = 0; i < pies; i++) {
      const size = r.pick(["medium", "large", "large", "large", "xlarge", "xlarge"] as Size[]);
      lines.push({ itemId: r.pick(pizzaPool), size, crust: r.chance(0.15) ? "thin" : size === "large" && r.chance(0.08) ? "deep_dish" : null, quantity: r.chance(0.12) ? 2 : 1, extraToppings: r.chance(0.3) ? [r.pick(EXTRAS)] : [], notes: r.chance(0.06) ? "well done" : null });
    }
    if (r.chance(0.6)) lines.push({ itemId: r.pick(DINNER_SIDES), quantity: 1 });
    if (r.chance(0.12)) lines.push({ itemId: r.pick(PASTAS), quantity: 1 });
  }
  if (r.chance(0.16)) lines.push({ itemId: seasonal && r.chance(0.4) ? "eggnog_tiramisu" : r.pick(DESSERTS), quantity: r.chance(0.3) ? 2 : 1 });
  return lines;
}

/** Drop extra toppings already on the pizza (the pricer rejects them) and unknown items. */
function cleanCart(menu: Menu, lines: CartLineInput[]): CartLineInput[] {
  return lines.flatMap((l) => {
    const item = menu.items.find((i) => i.id === l.itemId);
    if (!item) return [];
    if (item.kind !== "pizza") return [{ itemId: l.itemId, quantity: l.quantity, notes: l.notes ?? null }];
    return [{ ...l, crust: l.crust ?? null, extraToppings: (l.extraToppings ?? []).filter((t) => !item.defaultToppings.includes(t)), notes: l.notes ?? null }];
  });
}

export interface DemoContext {
  s: Services;
  db: DB;
  bid: string;
  tz: string;
  /** "Now" for the demo (the seed's clock). */
  now: number;
  today: string;
  ownerName: string;
  /** Run fn with the services' clock set to t. */
  asOf: <T>(t: number, fn: () => T) => T;
}

/** Bulk-insert 20 days of past orders (through ~45 minutes ago) and their customers. */
export function seedOrderHistory(c: DemoContext, menu: Menu): { orders: number; customers: Map<string, { id: string; phone: string; email: string | null }> } {
  const r = generator(20261206);
  const { db, bid, tz, today, now } = c;
  const at = (d: number, hhmm: string) => zonedToEpoch(addDays(today, d), hhmm, tz);
  const dayStart = (d: number) => at(d, "00:00");
  const hours: Record<number, [number, number]> = { 0: [12, 21], 1: [11, 22], 2: [11, 22], 3: [11, 22], 4: [11, 22], 5: [11, 23], 6: [11, 23] };
  const weekday = (d: number) => new Date(at(d, "12:00")).toLocaleDateString("en-US", { timeZone: tz, weekday: "short" });
  const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const FACTOR = [0.85, 0.66, 0.76, 0.83, 0.92, 1.22, 1.32];
  const BASE = 90;
  const RAINY_DAY = -7;

  // Customers: 20 regulars plus occasional ones, with unique 555-01xx phone numbers.
  const usedPhones = new Set<string>();
  const phone = () => {
    for (;;) {
      const p = `+1${r.pick(AREAS)}55501${String(Math.floor(r.next() * 100)).padStart(2, "0")}`;
      if (!usedPhones.has(p)) { usedPhones.add(p); return p; }
    }
  };
  const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, "").trim().replace(/\s+/g, ".")}@example.com`;
  interface Cust { id: string; name: string; phone: string; email: string | null; notes: string | null; tags: string[]; createdAt: number; source: string; first: number | null; last: number | null }
  const customers: Cust[] = [];
  for (const g of REGULARS) customers.push({ id: r.uuid(), name: g.name, phone: phone(), email: g.email ? emailOf(g.name) : null, notes: g.notes, tags: g.tags, createdAt: dayStart(-Math.floor(r.between(60, 400))) + 14 * 3600_000, source: r.pick(["web_order", "phone"]), first: null, last: null });
  const usedNames = new Set(customers.map((x) => x.name));
  while (customers.length < 150) {
    const name = `${r.pick(FIRST)} ${r.pick(LAST)}`;
    if (usedNames.has(name)) continue;
    usedNames.add(name);
    const note = r.chance(0.12) ? r.pick(["Allergic to nuts.", "Always asks for extra crispy.", "Prefers a call when the order is ready.", "No onions.", "Vegetarian.", "Likes extra sauce on the side.", "Picks up for the fire station crew."]) : null;
    customers.push({ id: r.uuid(), name, phone: phone(), email: r.chance(0.4) ? emailOf(name) : null, notes: note, tags: [], createdAt: 0, source: r.pick(["web_order", "web_order", "phone"]), first: null, last: null });
  }
  const occasional = customers.slice(REGULARS.length);
  const CATERING: Cust = { id: r.uuid(), name: "Northside Little League", phone: phone(), email: "northside.little.league@example.com", notes: "Team banquet catering. Contact: Tony Russo (coach).", tags: ["catering"], createdAt: dayStart(-30), source: "phone", first: null, last: null };
  customers.push(CATERING);

  // Plan every order first, then number them in time order.
  interface Plan { at: number; cart: CartLineInput[]; source: "web" | "phone"; walkIn: boolean; cust: Cust | null; name: string; cancel: boolean; meal: "lunch" | "dinner"; notes: string | null }
  const plans: Plan[] = [];
  const cutoff = now - 45 * MIN;
  const sample = (d: number, from: number, to: number, peak: number) => {
    // A triangular spread around the rush peak.
    const u = r.next();
    const f = (peak - from) / (to - from);
    const x = u < f ? from + Math.sqrt(u * (to - from) * (peak - from)) : to - Math.sqrt((1 - u) * (to - from) * (to - peak));
    return dayStart(d) + x * 60 * MIN;
  };
  for (let d = -(HISTORY_DAYS - 1); d <= 0; d++) {
    const dow = DOW[weekday(d)];
    const [open, close] = hours[dow];
    const rainy = d === RAINY_DAY;
    const count = Math.round(BASE * FACTOR[dow] * r.between(0.92, 1.08) * (rainy ? 1.2 : 1));
    const seasonal = d >= -SEASONAL_SINCE;
    for (let i = 0; i < count; i++) {
      const u = r.next();
      const [meal, t] = u < 0.36 ? ["lunch", sample(d, open + 0.25, 14.25, 12.4)] as const
        : u < 0.46 ? ["lunch", sample(d, 14.25, 17, 15.5)] as const
        : u < 0.95 ? ["dinner", sample(d, 17, Math.min(close - 0.5, 21), 18.6)] as const
        : ["dinner", sample(d, 20.5, close - 0.25, 21)] as const;
      if (t >= cutoff) continue; // later today hasn't happened yet
      const walkIn = !rainy && r.chance(0.2);
      const source: "web" | "phone" = walkIn ? "phone" : r.chance(rainy ? 0.6 : 0.42) ? "phone" : "web";
      const cust = !walkIn && r.chance(0.3) ? r.pick(occasional) : null;
      plans.push({ at: t, cart: cartFor(r, meal, seasonal), source, walkIn, cust, name: cust?.name ?? r.pick(FIRST), cancel: r.chance(0.022), meal, notes: walkIn ? "Walk-in at the counter" : rainy && r.chance(0.2) ? "Raining: please have it ready at the door" : null });
    }
    // Regulars on their days.
    for (const g of REGULARS) {
      if (!g.days.includes(dow) || !r.chance(Math.min(1, g.perWeek / g.days.length + 0.15))) continue;
      const t = g.meal === "lunch" ? sample(d, open + 0.1, 13.75, 12.2) : sample(d, 17.25, 20.5, 18.5);
      if (t >= cutoff) continue;
      const cust = customers.find((x) => x.name === g.name)!;
      plans.push({ at: t, cart: g.cart, source: r.chance(0.5) ? "web" : "phone", walkIn: false, cust, name: g.name, cancel: false, meal: g.meal, notes: null });
    }
  }
  // One big catering order: the Little League team banquet, 9 days ago.
  plans.push({ at: at(-9, "10:05"), cart: [
    { itemId: "cheese", size: "xlarge", quantity: 5 }, { itemId: "pepperoni", size: "xlarge", quantity: 5 }, { itemId: "margherita", size: "xlarge", quantity: 2 },
    { itemId: "wings", quantity: 4, notes: "2 buffalo, 2 BBQ" }, { itemId: "garlic_knots", quantity: 6 }, { itemId: "caesar_salad", quantity: 3 }, { itemId: "soda_2l", quantity: 8 }, { itemId: "cannoli", quantity: 12 },
  ], source: "phone", walkIn: false, cust: CATERING, name: CATERING.name, cancel: false, meal: "lunch", notes: "Catering: team banquet, pickup 12:30. Paid by invoice." });
  plans.sort((a, b) => a.at - b.at);

  const insOrder = db.prepare(`INSERT INTO orders (id, business_id, number, idempotency_key, payload_hash, source, customer_id, customer_name, phone, notes, status,
    subtotal_cents, tax_cents, total_cents, created_at, promised_at, quoted_at, quote_mode, base_prep_min, actual_prep_min, started_at, bake_started_at, ready_at, completed_at,
    cancelled_at, cancel_reason, access_token, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insItem = db.prepare(`INSERT INTO order_items (order_id, line_no, menu_item_id, name, kind, size, crust, toppings, extra_toppings, quantity, unit_price_cents, line_total_cents, notes, label)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insEvent = db.prepare("INSERT INTO order_events (order_id, at, type, from_status, to_status, actor, detail) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const insActivity = db.prepare("INSERT INTO activity (business_id, actor, kind, summary, link, created_at) VALUES (?, ?, 'order', ?, '/app/kitchen', ?)");
  const insCustomer = db.prepare(`INSERT INTO customers (id, business_id, name, email, phone, notes, tags, source, marketing_opt_in, opt_in_at, created_at, updated_at, last_activity_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  let n = 100;
  for (const p of plans) if (p.cust) { const t0 = Math.round(p.at); p.cust.first = Math.min(p.cust.first ?? t0, t0); p.cust.last = Math.max(p.cust.last ?? 0, t0); }
  tx(db, () => {
    // Customers first (orders point at them); one who hasn't ordered this month was seen before.
    for (const cu of customers) {
      const created = cu.createdAt || (cu.first ? cu.first - Math.floor(r.between(0, 200)) * 86_400_000 : dayStart(-Math.floor(r.between(25, 300))));
      const optIn = r.chance(0.35);
      insCustomer.run(cu.id, bid, cu.name, cu.email, cu.phone, cu.notes, JSON.stringify(cu.tags), cu.source, optIn ? 1 : 0, optIn ? created : null, created, cu.last ?? created, cu.last ?? created);
    }
    for (const p of plans) {
      const cart = cleanCart(menu, p.cart);
      const priced = priceCart(menu, cart);
      if (!priced.ok) continue;
      const id = r.uuid();
      n++;
      const units = expandUnits(menu, priced.lines);
      const basePrep = prepMinutes(units, { ...DEFAULT_SCHED_CONFIG, paceFactor: 1 }).minutes;
      const rush = p.meal === "dinner" && new Date(p.at).getUTCHours() >= 22 ? 1.4 : 1; // ~6 PM Eastern
      const wait = Math.round((p.cart.length > 6 ? 120 : r.between(14, 26) * rush) );
      const promised = p.at + wait * MIN;
      const oven = priced.lines.some((l) => { const it = menu.items.find((i) => i.id === l.itemId); return !!it && (it.kind === "pizza" || it.bakeMin > 0); });
      const started = p.at + r.between(1, 7) * MIN;
      const prep = Math.max(2, basePrep * r.between(0.85, 1.25)) * MIN;
      const bakeAt = oven ? started + prep : null;
      const ready = (bakeAt ?? started + prep) + (oven ? r.between(9, 13) : 0) * MIN;
      const done = ready + r.between(2, 14) * MIN;
      const cancelledAt = p.cancel ? p.at + r.between(2, 6) * MIN : null;
      const phone = p.cust?.phone ?? null;
      insOrder.run(id, bid, n, `demo-${n}`, createHash("sha256").update(JSON.stringify({ n, cart })).digest("hex"), p.source, p.cust?.id ?? null, p.name, phone, p.notes,
        p.cancel ? "cancelled" : "completed", priced.subtotalCents, priced.taxCents, priced.totalCents, Math.round(p.at), Math.round(promised), Math.round(promised), wait <= 16 ? "fast_track" : "queued",
        basePrep, p.cancel ? null : Math.round((prep / MIN) * 10) / 10, p.cancel ? null : Math.round(started), p.cancel || !bakeAt ? null : Math.round(bakeAt), p.cancel ? null : Math.round(ready), p.cancel ? null : Math.round(done),
        cancelledAt ? Math.round(cancelledAt) : null, p.cancel ? "customer called to cancel" : null, r.token(), p.cancel ? 3 : 6);
      priced.lines.forEach((l, i) => insItem.run(id, i + 1, l.itemId, l.name, l.kind, l.size, l.crust, JSON.stringify(l.toppings), JSON.stringify(l.extraToppings), l.quantity, l.unitPriceCents, l.lineTotalCents, l.notes, l.label));
      const t0 = Math.round(p.at);
      insEvent.run(id, t0, "created", null, "confirmed", p.source, JSON.stringify({ promisedAt: Math.round(promised), waitMin: wait, mode: wait <= 16 ? "fast_track" : "queued", confidence: "high", rangeMaxAt: null }));
      insEvent.run(id, t0, "status", "confirmed", "scheduled", "scheduler", null);
      if (cancelledAt) insEvent.run(id, Math.round(cancelledAt), "status", "scheduled", "cancelled", "Kitchen", JSON.stringify({ reason: "customer called to cancel" }));
      else {
        insEvent.run(id, Math.round(started), "status", "scheduled", "preparing", "Kitchen", null);
        if (bakeAt) insEvent.run(id, Math.round(bakeAt), "status", "preparing", "baking", "Kitchen", null);
        insEvent.run(id, Math.round(ready), "status", bakeAt ? "baking" : "preparing", "ready", "Kitchen", null);
        insEvent.run(id, Math.round(done), "status", "ready", "completed", "Kitchen", null);
      }
      insActivity.run(bid, p.walkIn ? "Counter" : p.source === "phone" ? "AI receptionist" : "Online ordering", `Order #${n} from ${p.name} — ${(priced.totalCents / 100).toFixed(2)} USD`, t0);
    }
  });
  return { orders: n - 100, customers: new Map(customers.map((x) => [x.name, { id: x.id, phone: x.phone, email: x.email }])) };
}

/** Everything else: the inbox, calendar, staff, tasks, money, documents and alerts. */
export async function seedWorkspace(c: DemoContext, custs: Map<string, { id: string; phone: string; email: string | null }>): Promise<void> {
  const { s, db, bid, tz, today, now, asOf } = c;
  const r = generator(1206);
  const ws = s.workspace(bid);
  const at = (d: number, hhmm: string) => zonedToEpoch(addDays(today, d), hhmm, tz);
  const fmt = (n: number) => `(${n.toString().slice(2, 5)}) ${n.toString().slice(5, 8)}-${n.toString().slice(8)}`;
  const pretty = (e164: string) => fmt(Number(e164.slice(1)));
  const weekdayOf = (d: number) => new Date(at(d, "12:00")).toLocaleDateString("en-US", { timeZone: tz, weekday: "short" });

  // ----- staff (8) and suppliers (3) -----
  const ownerEmail = process.env.DEMO_OWNER_EMAIL?.trim() || "alex.moreno@example.com";
  const ownerPhone = process.env.DEMO_OWNER_PHONE?.trim() || "(856) 555-0100";
  const shiftNote = (pattern: string, days: number[], hrs: number) => {
    const past = Array.from({ length: 20 }, (_, i) => -19 + i).filter((d) => days.includes(new Date(at(d, "12:00")).getUTCDay())).length;
    const next = Array.from({ length: 7 }, (_, i) => i + 1).filter((d) => days.includes(new Date(at(d, "12:00")).getUTCDay())).map((d) => `${weekdayOf(d)} ${addDays(today, d).slice(5)}`);
    return `Availability: ${pattern}. Last 20 days: ${past} shifts (~${past * hrs} h). Next 7 days: ${next.join(", ") || "off"}.`;
  };
  asOf(at(-60, "09:00"), () => {
    const staff: [string, string, string, number[], number][] = [
      ["Sam Rivera", "Kitchen manager", "Tue–Sat, 2 PM–close", [2, 3, 4, 5, 6], 9],
      ["Kofi Mensah", "Assistant manager", "Sun–Thu, 10 AM–6 PM", [0, 1, 2, 3, 4], 8],
      ["Jamie Ortiz", "Pizzaiolo (line cook)", "Wed–Sun, 4 PM–close", [3, 4, 5, 6, 0], 7],
      ["Priya Nair", "Line cook", "Mon–Fri, 11 AM–7 PM", [1, 2, 3, 4, 5], 8],
      ["Marcus Bell", "Prep cook", "Mon–Sat, 8 AM–2 PM", [1, 2, 3, 4, 5, 6], 6],
      ["Tess Wong", "Front counter lead", "Thu–Mon, 4 PM–close", [4, 5, 6, 0, 1], 7],
      ["Diego Alvarez", "Cashier (weekends)", "Fri–Sun evenings", [5, 6, 0], 6],
      ["Hannah Brooks", "Dishwasher / prep", "Tue–Sat, 5 PM–close", [2, 3, 4, 5, 6], 6],
    ];
    for (const [name, role, pattern, days, hrs] of staff) {
      const phone = `(${r.pick(["856", "609"])}) 555-01${String(10 + staff.findIndex((x) => x[0] === name)).padStart(2, "0")}`;
      s.contacts.create(bid, { kind: "staff", name, role, phone, email: `${name.split(" ")[0].toLowerCase()}@example.com`, notes: shiftNote(pattern, days, hrs) });
    }
    s.contacts.create(bid, { kind: "staff", name: c.ownerName, role: "Owner", phone: ownerPhone, email: ownerEmail, notes: "The owner. Send summaries and anything urgent here." });
    s.contacts.create(bid, { kind: "supplier", name: "Jersey Dairy", role: "Mozzarella and dairy supplier", phone: "(856) 555-0141", email: "orders@jerseydairy.example.com", notes: "Delivers Tue and Fri. Reorder mozzarella in 20 lb lots; order by 2 PM the day before. Net 15." });
    s.contacts.create(bid, { kind: "supplier", name: "Riverton Produce", role: "Produce and dry goods supplier", phone: "(856) 555-0142", email: "sales@rivertonproduce.example.com", notes: "Weekly produce on Mondays; flour and canned tomatoes too. Net 30." });
    s.contacts.create(bid, { kind: "supplier", name: "BoxCo", role: "Pizza box supplier", phone: "(856) 555-0143", email: "orders@boxco.example.com", notes: "Boxes in bundles of 50. 3-day lead time." });
  });
  // Jersey Dairy is also a customer record (an older habit of the demo: Amicable can email it by name).
  asOf(at(-30, "09:00"), () => ws.createCustomer({ name: "Jersey Dairy", email: "orders@jerseydairy.example.com", notes: "Supplier: mozzarella and dairy", source: "manual" }));

  // ----- inbox: ~40 conversations -----
  type Conv = [number, string, "chat" | "phone" | "message", string, [("customer" | "assistant" | "staff"), string][], "needs_reply" | "open" | "resolved", string];
  const known = [...custs.keys()].filter((n) => !/League|Jersey/.test(n));
  const who = (i: number) => known[(i * 7 + 3) % known.length];
  const convs: Conv[] = [
    [0, "10:42", "phone", "Denise Park", [["assistant", "Thanks for calling Amicable! Are you calling to place a pickup order?"], ["customer", "Hi, I'm organizing a staff lunch for about 40 people next Friday. Do you do catering?"], ["assistant", "I'd love to help with that. Catering is handled by our manager — can I take your name and number so they can call you back?"], ["customer", "Sure, Denise Park, 555-014-7781."]], "needs_reply", "Catering for ~40 people next Friday — wants a callback."],
    [0, "09:15", "chat", who(1), [["customer", "Do you have any nut-free desserts? My son is allergic."], ["assistant", "Our cannoli and zeppole don't contain nuts, but they're made in a kitchen that handles nuts, so I'll have the manager confirm."]], "needs_reply", "Nut allergy: which desserts are safe?"],
    [-1, "20:05", "message", who(2), [["customer", "Picked up order tonight and the wings were missing. Paid for them."]], "needs_reply", "Complaint: wings missing from last night's order."],
    [-1, "14:30", "chat", "Hillside Elementary PTA", [["customer", "Hi! We'd like 15 large pizzas for our winter concert on the 18th. Can you do a discount for a school?"], ["assistant", "Thanks for thinking of us! Let me get the manager to send a quote."]], "needs_reply", "Catering quote: 15 large pies for the PTA winter concert, asks for a school discount."],
    [-2, "18:50", "phone", who(3), [["assistant", "Thanks for calling Amicable! Are you calling to place a pickup order?"], ["customer", "My pizza was cold when I got home, I live five minutes away."], ["assistant", "I'm sorry about that. I'll pass this to the manager right away."]], "needs_reply", "Complaint: pizza arrived home cold."],
    [-2, "11:10", "chat", who(4), [["customer", "Are you open on Christmas Eve? What hours?"]], "needs_reply", "Asking about Christmas Eve hours."],
    [-3, "16:20", "message", "Riverton Rotary Club", [["customer", "Following up on the quote for our holiday luncheon on the 19th. Can we add 2 more trays of ziti?"]], "needs_reply", "Rotary luncheon: wants to add 2 trays of ziti to the quote."],
    [0, "11:55", "chat", who(5), [["customer", "Is the fig pizza still available this week?"], ["assistant", "Yes! The Holiday Fig & Prosciutto is on the menu through December."]], "open", "Asked about the seasonal fig pizza."],
    [-1, "12:40", "phone", who(6), [["assistant", "Thanks for calling Amicable!"], ["customer", "Can I change my order from medium to large?"], ["assistant", "Done — I've updated it to a large."]], "open", "Changed an order size."],
    [-4, "17:30", "chat", who(7), [["customer", "Do you sell gift cards?"], ["assistant", "We do — \$25 and \$50 cards at the counter."]], "open", "Gift card question."],
  ];
  const resolvedTopics: [string, "chat" | "phone" | "message", [("customer" | "assistant" | "staff"), string][], string][] = [
    ["Gluten-free question", "chat", [["customer", "Is your gluten-free crust safe for celiac?"], ["assistant", "It's available in small only and made in a shared kitchen, so we can't guarantee no cross-contact."], ["customer", "Thanks for being honest."]], "Gluten-free crust: told them it's a shared kitchen."],
    ["Hours", "chat", [["customer", "What time do you close on Sundays?"], ["assistant", "We're open 12 to 9 PM on Sundays."]], "Sunday hours."],
    ["Parking", "phone", [["customer", "Where do I park for pickup?"], ["assistant", "There's a free lot right behind the building."]], "Parking question."],
    ["Late order", "message", [["customer", "Order's 15 minutes late, any update?"], ["staff", "So sorry — it's coming out of the oven now. Added free garlic knots."], ["customer", "Thank you!"]], "Late order; comped garlic knots."],
    ["Wrong topping", "phone", [["customer", "Got mushrooms instead of sausage."], ["staff", "Apologies! We'll remake it now and refund the difference."]], "Wrong topping; remade and refunded."],
    ["Compliment", "message", [["customer", "Best pepperoni in town, the cups get so crispy. Thanks!"], ["staff", "That made our day — thank you!"]], "Compliment on the pepperoni."],
    ["Office lunch", "chat", [["customer", "Can I order 6 pies for 12:30 tomorrow for my office?"], ["assistant", "Absolutely — I've put it in for 12:30 pickup."]], "Office lunch, 6 pies, booked."],
    ["Delivery", "chat", [["customer", "Do you deliver to Cinnaminson?"], ["assistant", "We're pickup only, but online orders are ready in about 20 minutes."]], "Asked about delivery (pickup only)."],
    ["Rain", "phone", [["customer", "Are you still open in this rain?"], ["assistant", "Yes, open till 10 — we'll have your order ready at the door."]], "Open during the rainstorm?"],
    ["Birthday", "chat", [["customer", "Can you write happy birthday on the box?"], ["assistant", "Sure, we'll add it in the order notes."]], "Birthday note on the box."],
    ["Missing receipt", "message", [["customer", "Can you email me a receipt for last week's order?"], ["staff", "Sent to your email."]], "Receipt resent."],
    ["Spicy", "chat", [["customer", "Which pizza is the spiciest?"], ["assistant", "Add jalapeños to the Meat Lovers — it's the crowd favorite for heat."]], "Spicy recommendation."],
  ];
  for (let i = 0; convs.length < 40; i++) {
    const [, channel, msgs, summary] = resolvedTopics[i % resolvedTopics.length];
    const d = -Math.floor(2 + ((i * 11) % 18));
    convs.push([d, `${String(11 + ((i * 5) % 9)).padStart(2, "0")}:${String((i * 17) % 60).padStart(2, "0")}`, channel, who(10 + i), msgs, "resolved", summary]);
  }
  // Today's items happened "this morning" whatever time the demo is seeded (a cold start at 9 AM
  // still has Denise Park waiting), so they're pulled back to before now.
  const todayAt = (hhmm: string, minutesBeforeNow: number) => Math.min(at(0, hhmm), now - minutesBeforeNow * MIN);
  for (const [d, hhmm, channel, name, msgs, status, summary] of convs) {
    const start = d === 0 ? todayAt(hhmm, name === "Denise Park" ? 40 : hhmm < "10:00" ? 150 : 95) : at(d, hhmm);
    if (start > now) continue;
    const cu = custs.get(name);
    const contact = name === "Denise Park" ? "(555) 014-7781" : cu ? pretty(cu.phone) : `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`;
    const conv = asOf(start, () => ws.startConversation(channel, { customerName: name, contact }));
    msgs.forEach(([role, text], k) => asOf(start + (k + 1) * 60_000, () => ws.addMessage(conv, role, text)));
    let customerId = cu?.id ?? null;
    if (!customerId && name === "Denise Park") customerId = asOf(start, () => ws.createCustomer({ name, phone: "(555) 014-7781", source: "phone" })).id;
    asOf(start + (msgs.length + 1) * 60_000, () => ws.updateConversation(conv, { status, summary, customerId }));
    if (status === "needs_reply") asOf(start + (msgs.length + 1) * 60_000, () => s.platform.notify(bid, "message", `${name} needs a reply`, summary, "/app/inbox"));
  }

  // ----- calendar: tastings, supplier meetings, staff meetings, inspections -----
  const appts: [number, string, number, string, string, "booked" | "completed" | "cancelled" | "no_show", string | null][] = [
    [-15, "08:00", 90, "Oven maintenance (Bakers Pride service)", "Oven service tech", "completed", "Replaced deck stone in oven 2."],
    [-13, "09:30", 60, "Health inspection", "Riverton Township Health Dept.", "completed", "Passed, score 96. One note: date-label the walk-in containers."],
    [-12, "15:00", 45, "Catering tasting", "Northside Little League", "completed", "Chose cheese, pepperoni and margherita for the banquet."],
    [-10, "09:30", 30, "Supplier meeting: Jersey Dairy rep", "Jersey Dairy", "completed", "Holiday pricing locked through January."],
    [-8, "14:00", 45, "Catering tasting", "Kessler family", "no_show", null],
    [-6, "15:30", 60, "Menu photo shoot", "Riverton Gazette", "cancelled", "Photographer rescheduled to January."],
    [-5, "14:30", 45, "Catering tasting", "Hillside Elementary PTA", "completed", "Wants 15 large pies for the winter concert."],
    [-3, "09:00", 30, "Supplier meeting: Riverton Produce", "Riverton Produce", "completed", "Switching to San Marzano #10 cans."],
    [2, "10:30", 30, "Supplier meeting: BoxCo (new 18\" boxes)", "BoxCo", "booked", null],
    [3, "15:00", 45, "Catering tasting", "Kessler family", "booked", "Rehearsal dinner for 30 on the 20th."],
    [5, "08:30", 90, "Hood & fire-suppression inspection", "Garden State Fire Safety", "booked", "Clean the hood vents before this."],
    [6, "14:00", 45, "Catering tasting", "Riverton Rotary Club", "booked", "Holiday luncheon on the 19th."],
  ];
  for (let d = -19; d <= 7; d++) if (new Date(at(d, "12:00")).getUTCDay() === 1) appts.push([d, "10:00", 45, "Weekly staff meeting", "Team", d < 0 ? "completed" : "booked", d < 0 ? "Covered the weekend rush and holiday schedule." : null]);
  for (const [d, hhmm, dur, service, name, status, notes] of appts) {
    const startsAt = at(d, hhmm);
    const a = asOf(Math.min(startsAt, now) - 3 * 86_400_000, () => ws.createAppointment({ customerName: name, customerId: custs.get(name)?.id ?? null, service, startsAt, durationMin: dur, notes, source: "manual" }));
    if (status !== "booked") asOf(Math.min(startsAt + dur * MIN, now), () => ws.updateAppointment(a.id, { status }));
  }

  // ----- tasks: open, overdue and done -----
  const tasks: [number, string, string | null, number | null, "low" | "normal" | "high", boolean][] = [
    [-18, "Deep-clean the walk-in cooler", "Health inspector note: date-label every container.", -12, "high", true],
    [-16, "Order holiday menu inserts from the printer", null, -10, "normal", true],
    [-14, "Train Diego on the new register", null, -9, "normal", true],
    [-11, "Call Riverton Produce about the tomato delivery", "Last two deliveries were short a case.", -1, "normal", false],
    [-9, "Send the Little League invoice", null, -8, "high", true],
    [-8, "Clean the hood vents", "Before the fire-suppression inspection.", 4, "high", false],
    [-7, "Fix the wobbly table by the window", null, -2, "low", false],
    [-6, "Renew the food handler permit (Sam)", "Expires end of the month; online course + $35 fee.", 9, "high", false],
    [-5, "Post holiday hours on the door and website", null, -1, "normal", false],
    [-4, "Order more 16-inch pizza boxes", "Down to 3 bundles.", 0, "high", false],
    [-3, "Restock garlic parm wing sauce (86'd)", "Supplier backordered until Thursday.", 3, "normal", false],
    [-2, "Reply to the Hillside PTA quote request", null, 1, "high", false],
    [-2, "Schedule extra staff for Dec 18–24", null, 2, "normal", false],
    [-1, "Count the walk-in before the dairy order", null, -1, "normal", true],
    [0, "Renew food service permit before it expires", "License RFE-2026-0417 expires in 20 days.", 14, "high", false],
  ];
  for (const [d, title, notes, due, priority, done] of tasks) {
    const t = asOf(at(d, "09:10"), () => ws.createTask({ title, notes, dueAt: due == null ? null : at(due, "17:00"), priority, source: "manual" }));
    if (done) asOf(at(due ?? d, "16:30"), () => ws.updateTask(t.id, { status: "done" }));
  }

  // ----- money: supplier bills and running costs, invoices and quotes -----
  const exp: [number, number, string, string, string][] = [];
  for (let d = -19; d <= 0; d++) {
    const dow = new Date(at(d, "12:00")).getUTCDay();
    if (dow === 2 || dow === 5) exp.push([d, Math.round(r.between(78_000, 96_000)), "Jersey Dairy", "Mozzarella (60 lb) and ricotta", "Inventory / Cost of Goods"]);
    if (dow === 1) exp.push([d, Math.round(r.between(58_000, 72_000)), "Riverton Produce", "Weekly produce, flour and tomatoes", "Inventory / Cost of Goods"]);
    if (dow === 4 && d <= -2) exp.push([d, Math.round(r.between(26_000, 34_000)), "BoxCo", "Pizza boxes (6 bundles)", "Inventory / Cost of Goods"]);
    if (dow === 5 && d % 14 === 0) exp.push([d, 912_000, "Gusto Payroll", "Payroll (2 weeks, 8 staff)", "Payroll"]);
  }
  exp.push([-16, 912_000, "Gusto Payroll", "Payroll (2 weeks, 8 staff)", "Payroll"], [-2, 918_500, "Gusto Payroll", "Payroll (2 weeks, 8 staff)", "Payroll"]);
  exp.push([-17, 520_000, "Market Street Properties", "Rent (monthly)", "Rent & Utilities"], [-14, 41_200, "PSE&G", "Electric bill", "Rent & Utilities"], [-11, 18_900, "NJ Natural Gas", "Gas (ovens)", "Rent & Utilities"],
    [-9, 6_500, "Riverton Gazette", "Holiday coupon ad", "Marketing & Advertising"], [-15, 38_500, "Bakers Pride Service", "Oven 2 deck stone", "Equipment"], [-6, 4_900, "Square", "Card reader subscription", "Software & Subscriptions"],
    [-4, 3_500, "Riverton Township", "Food handler course fee", "Taxes & Licenses"], [-1, 12_400, "BoxCo", "Rush order: 16-inch boxes", "Inventory / Cost of Goods"]);
  for (const [d, cents, vendor, desc, cat] of exp) asOf(at(d, "10:00"), () => ws.createExpense({ spentAt: at(d, "10:00"), amountCents: cents, vendor, description: desc, category: cat }));

  const tax = 6.625;
  const inv = (d: number, kind: "invoice" | "quote", name: string, items: { description: string; quantity: number; unitCents: number }[], dueIn: number | null, status: "draft" | "sent" | "paid" | "accepted" | "declined", paidOn: number | null, notes: string | null) => {
    const i = asOf(at(d, "11:00"), () => ws.createInvoice({ kind, customerName: name, customerContact: custs.get(name)?.email ?? `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`, customerId: custs.get(name)?.id ?? null, items, taxRatePct: tax, dueInDays: dueIn, notes, status: status === "paid" ? "sent" : status }));
    if (status === "paid" && paidOn != null) asOf(at(paidOn, "15:00"), () => ws.setInvoiceStatus(i.id, "paid"));
  };
  inv(-9, "invoice", "Northside Little League", [{ description: "XL pizzas (team banquet)", quantity: 12, unitCents: 2100 }, { description: "Wings (10)", quantity: 4, unitCents: 1399 }, { description: "Garlic knots, salads, sodas, cannoli", quantity: 1, unitCents: 14_900 }], 14, "paid", -4, "Team banquet catering.");
  inv(-19, "invoice", "Hillside Elementary PTA", [{ description: "Large pizzas (bake sale)", quantity: 10, unitCents: 1700 }, { description: "Garlic knots (6)", quantity: 6, unitCents: 650 }], 14, "sent", null, "Fall bake sale. Net 14: now overdue.");
  inv(-6, "invoice", "Oakwood Dental", [{ description: "Office lunch: large pizzas", quantity: 5, unitCents: 1900 }, { description: "Caesar salads", quantity: 3, unitCents: 899 }], 14, "paid", -3, null);
  inv(-3, "invoice", "Riverton Public Library", [{ description: "Holiday party: XL pizzas", quantity: 6, unitCents: 2100 }, { description: "Cannoli", quantity: 24, unitCents: 450 }], 21, "sent", null, null);
  inv(-1, "invoice", "Garden Club of Riverton", [{ description: "Large Margherita", quantity: 4, unitCents: 1950 }], 14, "draft", null, null);
  inv(-12, "quote", "Kessler family", [{ description: "Rehearsal dinner for 30: pizzas, salads, ziti trays", quantity: 1, unitCents: 68_000 }], 30, "sent", null, "Tasting rebooked for this week.");
  inv(-7, "quote", "Riverton Rotary Club", [{ description: "Holiday luncheon: baked ziti trays", quantity: 4, unitCents: 6_500 }, { description: "Large pizzas", quantity: 8, unitCents: 1900 }], 30, "accepted", null, null);
  inv(-14, "quote", "Cinnaminson Soccer Club", [{ description: "End-of-season party: XL pizzas", quantity: 15, unitCents: 2000 }], 30, "declined", null, "Went with a place closer to the field.");

  // ----- regular (standing) pickup orders -----
  for (const [name, lines, summary, days, time] of [
    ["Owen Hart", [{ itemId: "pepperoni", size: "large", crust: "thin", extraToppings: [], quantity: 1, notes: "extra crispy" }], "1 large Pepperoni (thin, extra crispy)", [5], "18:00"],
    ["Maria Gallo", [{ itemId: "cheese", size: "xlarge", crust: null, extraToppings: [], quantity: 2, notes: null }], "2 XL Classic Cheese", [2], "12:15"],
  ] as const) {
    try { asOf(at(-20, "10:00"), () => s.standing.create(bid, { customerName: name, phone: custs.get(name)?.phone ?? null, lines: lines as never, summary, weekdays: [...days], pickupTime: time, notes: null, createdBy: c.ownerName })); } catch { /* fine without it */ }
  }

  // ----- documents with summaries -----
  const docs: [number, string, string, string, string, number | null][] = [
    [-120, "Food Establishment License.txt", "Licenses & Permits", `RIVERTON TOWNSHIP HEALTH DEPARTMENT\nRETAIL FOOD ESTABLISHMENT LICENSE\n\nLicensee: Amicable LLC\nEstablishment: Amicable, 214 Market Street, Riverton, NJ\nLicense No.: RFE-2026-0417\nRisk type: 3\nIssued: ${addDays(today, -345)}\nExpires: ${addDays(today, 20)}\n\nThis license must be posted in public view. Renewal applications must be received 14 days before expiration.`,
      "Retail food establishment license RFE-2026-0417 for Amicable; expires in 20 days, renewal due 14 days before.", 20],
    [-200, "Lease Summary - 214 Market Street.txt", "Contracts", `LEASE SUMMARY (fictional)\nLandlord: Market Street Properties LLC\nPremises: 214 Market Street, Riverton, NJ (1,850 sq ft + rear lot)\nTerm: 5 years, ending ${addDays(today, 540)}\nRent: $5,200/month, due the 1st; 3% annual increase\nCAM: included\nRenewal option: one 5-year option, notice 180 days before end\nUse: restaurant (pizzeria), pickup and dine-in up to 20 seats\nSignage: front facade, landlord approval for changes`,
      "5-year lease at $5,200/month (3% yearly increase), one 5-year renewal option with 180 days' notice.", 540],
    [-13, "Health Inspection Report.txt", "Licenses & Permits", `RIVERTON TOWNSHIP HEALTH DEPARTMENT - ROUTINE INSPECTION\nDate: ${addDays(today, -13)}\nEstablishment: Amicable, 214 Market Street\nResult: PASS - score 96/100\nObservations:\n1. Some walk-in containers missing date labels (corrected on site).\n2. Hand sink by the prep line partially blocked by a cart (moved).\nNext routine inspection: within 12 months.`,
      "Routine inspection passed with 96/100; two minor notes (date labels in the walk-in, hand sink access), both corrected on site.", null],
    [-90, "Supplier Agreement - Jersey Dairy.txt", "Contracts", `SUPPLY AGREEMENT (fictional)\nSupplier: Jersey Dairy Co.\nBuyer: Amicable LLC\nProducts: whole-milk mozzarella (20 lb loaves), ricotta, parmesan\nPricing: mozzarella $4.15/lb, locked through ${addDays(today, 45)}\nDelivery: Tuesdays and Fridays; orders by 2 PM the day before\nPayment: net 15\nTerm: 12 months, auto-renews; 30 days' written notice to cancel`,
      "12-month dairy supply deal: mozzarella at $4.15/lb locked for 45 more days, deliveries Tue/Fri, net 15, 30 days' notice to cancel.", 45],
    [-20, "Catering Menu 2026.txt", "Marketing", `AMICABLE CATERING MENU\nPizza party packs:\n- 10 large pies: $175 (save $15)\n- 5 XL pies + 3 wings + 2 salads: $165\nTrays (serves 10-12): baked ziti $65, penne alla vodka $70, Caesar $45\nDesserts: cannoli tray (24) $95\nOrder 48 hours ahead. Pickup only. Tax added.`,
      "Catering packs and trays for groups (10 large pies $175, ziti trays $65), 48 hours' notice, pickup only.", null],
  ];
  for (const [d, filename, category, text, summary, expiresIn] of docs) {
    const doc = await asOf(at(d, "11:00"), () => s.docs.upload(bid, { filename, buffer: Buffer.from(text) }, { category }));
    db.prepare("UPDATE documents SET summary = ?, analysis_status = 'done', details = ?, expires_at = ? WHERE id = ?")
      .run(summary, JSON.stringify({ keyDetails: [], missing: [], actionItems: [], dates: expiresIn != null ? [{ label: "Expires", date: addDays(today, expiresIn) }] : [] }), expiresIn != null ? at(expiresIn, "12:00") : null, doc.id);
  }

  // ----- alerts -----
  for (const [d, hhmm, kind, title, body, link, read] of [
    [-9, "10:10", "order", "Big catering order: Northside Little League", "12 XL pies and sides for 12:30 pickup.", "/app/kitchen", true],
    [-7, "18:40", "insight", "Rainy-night rush", "Orders up 20% tonight with the rain; phone orders up most.", "/app/insights", true],
    [-4, "09:00", "invoice", "Hillside Elementary PTA invoice is overdue", "Due 5 days ago.", "/app/finance", false],
    [-1, "21:30", "insight", "Saturday was your best day this month", "Busiest dinner rush since November.", "/app/insights", false],
    [0, "08:00", "reminder", "Food establishment license expires in 20 days", "Renewal must be in 14 days before it expires.", "/app/documents", false],
    [0, "08:05", "inventory", "Pizza boxes running low", "Down to about 3 bundles of 16-inch boxes before Thursday's BoxCo delivery.", "/app/tasks", false],
  ] as const) {
    const t = d === 0 ? todayAt(hhmm, hhmm === "08:00" ? 180 : 175) : at(d, hhmm);
    if (t > now) continue;
    asOf(t, () => s.platform.notify(bid, kind, title, body, link));
    if (read) db.prepare("UPDATE notifications SET read_at = ? WHERE business_id = ? AND title = ?").run(t + 3600_000, bid, title);
  }

  // Past supplier reorder emails (what Amicable sent), for "reorder like last time".
  const insOut = db.prepare("INSERT INTO outbound_log (id, business_id, channel, to_address, to_name, subject, body, status, provider_id, detail, actor, created_at, updated_at) VALUES (?, ?, 'email', ?, ?, ?, ?, 'sent', ?, NULL, ?, ?, ?)");
  for (const [d, to, name, subject, body] of [
    [-14, "orders@jerseydairy.example.com", "Jersey Dairy", "Mozzarella order", "Hi Jersey Dairy team,\n\nPlease send 20 lb of whole-milk mozzarella with Friday's delivery.\n\nThanks,\nAlex"],
    [-7, "orders@jerseydairy.example.com", "Jersey Dairy", "Mozzarella order", "Hi Jersey Dairy team,\n\nPlease send 20 lb of whole-milk mozzarella with Friday's delivery.\n\nThanks,\nAlex"],
    [-5, "orders@boxco.example.com", "BoxCo", "Pizza boxes", "Hi BoxCo,\n\nPlease send 6 bundles of 16-inch boxes and 2 bundles of 12-inch.\n\nThanks,\nAlex"],
  ] as const) {
    const t = at(d, "09:30");
    insOut.run(r.uuid(), bid, to, name, subject, body, `demo-${d}`, `${c.ownerName} (via Amicable)`, t, t);
  }
  setSetting(db, bid, "demo_seed", DEMO_SEED_TAG);
}
