import { intakeFactsSchema, siteCopySchema, type IntakeFacts, type SiteCopy } from "@/lib/sites/schemas";

const PHOTO_A = "a".repeat(32) + ".jpg";

export function facts(overrides: Record<string, unknown> = {}): IntakeFacts {
  return intakeFactsSchema.parse({
    businessName: "Joe's Pizza",
    category: "restaurant",
    tagline: "Slices and pies",
    about: "We make pizza by the slice and whole pies, plus garlic knots.",
    phone: "973-555-0142",
    email: "hello@joespizza.example",
    address: { street: "12 Main Street", town: "Millburn", state: "NJ", zip: "07041" },
    hours: [
      { day: "mon", open: "11:00", close: "21:00" },
      { day: "tue", open: "11:00", close: "21:00" },
      { day: "sat", open: "11:00", close: "22:30" },
      { day: "sun", closed: true },
    ],
    services: [
      { name: "Plain slice", price: "$3.50", description: "Tomato sauce and mozzarella." },
      { name: "Whole pie", price: "$18" },
      { name: "Garlic knots" },
    ],
    photos: [{ id: PHOTO_A, alt: "A pizza on a counter" }],
    facebookUrl: "https://www.facebook.com/joespizza.example",
    ...overrides,
  });
}

/** One realistic set of facts per template. */
export const FACTS_BY_CATEGORY: Record<string, IntakeFacts> = {
  restaurant: facts(),
  salon: facts({
    businessName: "Studio Nine Barbers",
    category: "salon",
    about: "A small barbershop. Walk-ins and appointments.",
    services: [{ name: "Haircut", price: "$30" }, { name: "Beard trim", price: "$15", description: "Shape and line-up." }],
    tagline: undefined,
  }),
  repair: facts({
    businessName: "Maple Auto Repair",
    category: "repair",
    about: "Cars and light trucks.",
    services: [{ name: "Oil change", price: "from $60" }, { name: "Brake service" }],
    tagline: undefined,
  }),
  medical: facts({
    businessName: "Essex Family Dental",
    category: "medical",
    about: "A dental office for adults and children.",
    services: [{ name: "Cleanings" }, { name: "Fillings", description: "Repair of cavities." }],
    tagline: undefined,
  }),
  retail: facts({
    businessName: "The Paper Fox",
    category: "retail",
    about: "A gift and stationery shop.",
    services: [{ name: "Greeting cards" }, { name: "Notebooks" }, { name: "Candles" }],
    tagline: undefined,
  }),
};

/** Copy that follows every rule: no claims, no digits, nothing invented. */
export function goodCopy(f: IntakeFacts, overrides: Partial<SiteCopy> = {}): SiteCopy {
  const described = f.services.findIndex((s) => s.description);
  return siteCopySchema.parse({
    heroHeadline: `${f.businessName} in ${f.address?.town ?? "Essex County"}`,
    heroSubheadline: "See what we offer, when we are open, and how to reach us.",
    aboutTitle: `About ${f.businessName}`,
    aboutParagraphs: f.about ? [f.about] : [],
    servicesIntro: "Here is what we offer.",
    serviceBlurbs: described >= 0 ? [{ index: described, blurb: f.services[described].description }] : [],
    ctaLabel: "Get in touch",
    metaDescription: `${f.businessName} in ${f.address?.town ?? "Essex County"}, NJ. Services, hours and contact details.`,
    ...overrides,
  });
}
