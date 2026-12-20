/**
 * Step 1 check: one tiny call to each AI provider, reports PASS or FAIL.
 *
 *   npm run ai:check
 *
 * Reads the AI keys from .env.local (see .env.example). Sends no business
 * data, prints no keys, and exits 1 if any provider that has a key fails, or if
 * none has one.
 */
import { z } from "zod";

import { AI_MODELS, type AiRole } from "../config/ai-models.ts";
import { aiKeysOf, loadServerEnv, redactSecrets } from "../lib/server/env.ts";
import { AiProviderError, createAiClient, extractJson } from "../lib/server/ai/providers.ts";

const result = loadServerEnv();
if (!result.ok) {
  console.error("Environment problems (values are never shown):");
  for (const p of result.problems) console.error(`  - ${p}`);
  process.exit(1);
}
const env = result.env;
const client = createAiClient({ keys: aiKeysOf(env) });

const pong = z.object({ ok: z.literal(true), word: z.string() });

async function check(label: string, role: AiRole): Promise<boolean> {
  const spec = AI_MODELS[role].primary;
  if (!client.hasKey(spec.provider)) {
    console.log(`SKIP  ${label.padEnd(10)} no API key set (${spec.provider.toUpperCase()}_API_KEY)`);
    return true;
  }
  try {
    const reply = await client.generateText(role, spec, {
      system: "You reply with JSON only.",
      prompt: 'Return exactly this JSON and nothing else: {"ok": true, "word": "essex"}',
      json: true,
    });
    pong.parse(extractJson(reply.text));
    console.log(`PASS  ${label.padEnd(10)} ${spec.model}  ${reply.ms} ms`);
    return true;
  } catch (err) {
    const why = err instanceof AiProviderError ? `${err.code}${err.status ? ` (HTTP ${err.status})` : ""}: ${err.message}` : (err as Error).message;
    console.log(`FAIL  ${label.padEnd(10)} ${spec.model}  ${redactSecrets(why, env)}`);
    return false;
  }
}

/** Each extra Gemini key on its own, so a bad one can't hide behind the others. */
async function checkGeminiKey(key: string, number: number): Promise<boolean> {
  const spec = AI_MODELS["healthcheck-gemini"].primary;
  try {
    const reply = await createAiClient({ keys: { ...aiKeysOf(env), gemini: key, geminiSpares: [] } }).generateText("healthcheck-gemini", spec, {
      system: "You reply with JSON only.",
      prompt: 'Return exactly this JSON and nothing else: {"ok": true, "word": "essex"}',
      json: true,
    });
    pong.parse(extractJson(reply.text));
    console.log(`PASS  Gemini key ${number}  ${spec.model}  ${reply.ms} ms`);
    return true;
  } catch (err) {
    const why = err instanceof AiProviderError ? `${err.code}: ${err.message}` : (err as Error).message;
    console.log(`FAIL  Gemini key ${number}  ${spec.model}  ${redactSecrets(why, env)}`);
    return false;
  }
}

const geminiKeys = [env.geminiKey, ...env.geminiSpareKeys].filter((k): k is string => Boolean(k));
const results = [
  ...(await geminiKeys.reduce<Promise<boolean[]>>(async (done, key, i) => [...(await done), await checkGeminiKey(key, i + 1)], Promise.resolve([]))),
  await check("Groq", "healthcheck-groq"),
  await check("OpenRouter", "healthcheck-openrouter"),
  await check("NVIDIA", "healthcheck-nvidia"),
];
process.exit(client.available().length > 0 && results.every(Boolean) ? 0 : 1);
