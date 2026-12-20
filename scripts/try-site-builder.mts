/**
 * Runs the REAL pipeline (live Gemini + Groq) on sample owner facts and prints
 * what happened. Uses about 5 free-tier calls per business.
 *
 *   npm run ai:try                     all five categories
 *   npm run ai:try -- restaurant       one category
 *
 * Writes each finished page to a temp folder so you can open it in a browser.
 * Prints model names and results only: never keys, prompts or facts.
 */
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { aiKeysOf, loadServerEnv } from "../lib/server/env.ts";
import { generateSite } from "../lib/server/ai/pipeline.ts";
import { createAiClient } from "../lib/server/ai/providers.ts";
import { intakeFactsSchema, type IntakeFacts } from "../lib/sites/schemas.ts";

const env = loadServerEnv();
if (!env.ok) {
  console.error(`Environment problems: ${env.problems.join("; ")}`);
  process.exit(1);
}

const base = {
  phone: "973-555-0142",
  address: { street: "12 Main Street", town: "Millburn", state: "NJ", zip: "07041" },
  hours: [
    { day: "mon", open: "09:00", close: "17:00" },
    { day: "tue", open: "09:00", close: "17:00" },
    { day: "sat", open: "10:00", close: "14:00" },
    { day: "sun", closed: true },
  ],
};

const SAMPLES: Record<string, unknown> = {
  restaurant: {
    ...base,
    businessName: "Joe's Pizza",
    category: "restaurant",
    about: "We make pizza by the slice and whole pies, plus garlic knots and salads.",
    services: [
      { name: "Plain slice", price: "$3.50", description: "Tomato sauce and mozzarella." },
      { name: "Whole pie", price: "$18" },
      { name: "Garlic knots", price: "$5" },
    ],
  },
  salon: {
    ...base,
    businessName: "Studio Nine Barbers",
    category: "salon",
    about: "A small barbershop. Walk-ins and appointments.",
    services: [{ name: "Haircut", price: "$30" }, { name: "Beard trim", price: "$15", description: "Shape and line-up." }],
  },
  repair: {
    ...base,
    businessName: "Maple Auto Repair",
    category: "repair",
    about: "We work on cars and light trucks.",
    services: [{ name: "Oil change", price: "from $60" }, { name: "Brake service" }, { name: "Tire rotation" }],
  },
  medical: {
    ...base,
    businessName: "Essex Family Dental",
    category: "medical",
    about: "A dental office for adults and children.",
    services: [{ name: "Cleanings" }, { name: "Fillings", description: "Repair of cavities." }],
  },
  retail: {
    ...base,
    businessName: "The Paper Fox",
    category: "retail",
    about: "A gift and stationery shop.",
    services: [{ name: "Greeting cards" }, { name: "Notebooks" }, { name: "Candles" }],
  },
};

const only = process.argv[2];
const client = createAiClient({ keys: aiKeysOf(env.env) });
const outDir = path.join(os.tmpdir(), "essex-site-samples");
await mkdir(outDir, { recursive: true });

let failed = 0;
for (const [name, raw] of Object.entries(SAMPLES)) {
  if (only && only !== name) continue;
  const facts: IntakeFacts = intakeFactsSchema.parse(raw);
  const started = Date.now();
  try {
    const out = await generateSite({ client, requestId: name }, { businessId: `sample-${name}`, facts });
    const file = path.join(outDir, `${name}.html`);
    await writeFile(file, out.html);
    console.log(`\n${name}: ${out.status.toUpperCase()}  ${((Date.now() - started) / 1000).toFixed(1)}s  fix rounds ${out.fixRounds}  reviewed ${out.reviewed}`);
    console.log(`  steps: ${out.steps.map((s) => `${s.step}→${s.provider}/${s.model}${s.fellBack ? "(fallback)" : ""}`).join("  ")}`);
    for (const i of out.issues) console.log(`  ${i.severity.toUpperCase()} [${i.code}] ${i.message}`);
    console.log(`  page: ${file}`);
    if (out.status !== "ok") failed++;
  } catch (err) {
    failed++;
    console.log(`\n${name}: ERROR ${(err as Error).name}: ${(err as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
