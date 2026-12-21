import { describe, expect, it, vi } from "vitest";

import { createToolModels } from "@/lib/server/ai/interactive";
import { createAiClient } from "@/lib/server/ai/providers";
import { runCustomerTool } from "@/lib/server/customer-tools";
import { HttpError } from "@/lib/server/sites/http";
import { ALL_KEYS, fakeProviders, testClientOptions } from "./helpers/fake-ai";

const bakery = { id: "osm-node-1", name: "Oak Street Bakery", facts: [
  { id: "hours", label: "Regular hours", value: "Saturday: 8:00 AM – 3:00 PM" },
  { id: "offer-1", label: "Published offer terms", value: "Two pastries for $6. Weekdays only.", source: "https://example.com/offers" },
] };
const bookstore = { id: "osm-node-2", name: "Maple Books", facts: [{ id: "address", label: "Listed address", value: "10 Main St" }] };
const match = { tool: "match" as const, places: [bakery.id, bookstore.id], question: "Which lists Saturday hours?" };
const visit = { tool: "visit" as const, placeId: bakery.id, question: "Can I use the pastry offer on Saturday?" };

const shortlist = { matches: [{ businessId: bakery.id, note: "The bakery lists Saturday hours.", factIds: ["hours"] }], gap: null };

describe("customer AI tools", () => {
  it("drafts and reviews as separate jobs, and cites the listing's own facts", async () => {
    const fake = fakeProviders((call) => (call.system.includes("Independently check") ? { json: { approved: true } } : { json: shortlist }));
    const reserve = vi.fn();
    const { draft, review } = createToolModels(createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options), reserve);
    const result = await runCustomerTool(match, [bakery, bookstore], draft, review);
    expect(result).toMatchObject({ tool: "match", matches: [{ name: bakery.name, facts: [bakery.facts[0]] }] });
    expect(fake.calls.map((c) => c.provider)).toEqual(["groq", "gemini"]);
    expect(fake.calls[0].system).toContain("2–3 sentences for a basic question and 5–6 sentences");
    expect(fake.calls[0].system).toContain("across all notes and the gap together");
    expect(fake.calls[1].prompt).toContain(bakery.facts[0].value);
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it("still answers when OpenRouter's daily allowance and Groq are both spent", async () => {
    const fake = fakeProviders((call) => {
      if (call.provider === "openrouter") return { status: 429, message: "Rate limit exceeded: free-models-per-day." };
      if (call.provider === "groq") return { status: 429 };
      return call.system.includes("Independently check") ? { json: { approved: true } } : { json: shortlist };
    });
    const { draft, review } = createToolModels(createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options), vi.fn());
    await expect(runCustomerTool(match, [bakery, bookstore], draft, review)).resolves.toMatchObject({ tool: "match" });
  });

  it("sends an invented fact back to the model before giving up on it", async () => {
    let drafts = 0;
    const fake = fakeProviders((call) => {
      if (call.system.includes("Independently check")) return { json: { approved: true } };
      return { json: drafts++ === 0 ? { matches: [{ businessId: bakery.id, note: "It opens Saturday.", factIds: ["parking"] }], gap: null } : shortlist };
    });
    const { draft, review } = createToolModels(createAiClient(testClientOptions(fake.fetchImpl).options), vi.fn());
    await expect(runCustomerTool(match, [bakery, bookstore], draft, review)).resolves.toMatchObject({ matches: [{ facts: [bakery.facts[0]] }] });
    expect(fake.calls[1].prompt).toContain("previous reply was rejected");
  });

  it("says plainly when every free service is limited, and when no key is set", async () => {
    const fake = fakeProviders(() => ({ status: 429 }));
    const { draft } = createToolModels(createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options), vi.fn());
    await expect(draft("Draft", {})).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(() => createToolModels(null, vi.fn())).toThrow(/aren’t available/);
  });

  it("does not call a model when the app's own allowance is exhausted", async () => {
    const fake = fakeProviders(() => ({ json: {} }));
    const reserve = vi.fn().mockRejectedValue(new HttpError(429, "RATE_LIMITED", "App allowance reached"));
    await expect(createToolModels(createAiClient(testClientOptions(fake.fetchImpl).options), reserve).draft("Draft", {})).rejects.toThrow("App allowance reached");
    expect(fake.calls).toHaveLength(0);
  });

  it("rejects an invented listing or a citation borrowed from another business", async () => {
    for (const bad of [{ businessId: "osm-node-999", factIds: ["hours"] }, { businessId: bookstore.id, factIds: ["hours"] }]) {
      const review = vi.fn();
      const writer = vi.fn().mockResolvedValue({ matches: [{ ...bad, note: "It opens Saturday." }], gap: null });
      await expect(runCustomerTool(match, [bakery, bookstore], writer, review)).rejects.toMatchObject({ code: "CHECKS_FAILED" });
      expect(review).not.toHaveBeenCalled();
    }
  });

  it("checks the published restriction and returns its original source", async () => {
    const writer = vi.fn().mockResolvedValue({ status: "supported", answer: "The offer is weekdays only.", factIds: ["offer-1"], followUp: null });
    const review = vi.fn().mockResolvedValue({ approved: true });
    await expect(runCustomerTool(visit, [bakery], writer, review)).resolves.toMatchObject({
      status: "supported", facts: [{ source: bakery.facts[1].source, value: bakery.facts[1].value }],
    });
    review.mockResolvedValueOnce({ approved: false });
    await expect(runCustomerTool(visit, [bakery], writer, review)).rejects.toMatchObject({ code: "CHECKS_FAILED" });
  });

  it("accepts a detailed visit answer longer than the previous limit", async () => {
    const answer = [
      "The bakery's offer lists two pastries for six dollars on weekdays.",
      "The Saturday hours tell you when you can visit and do not extend the promotion.",
      "You can visit on Saturday between eight in the morning and three in the afternoon.",
      "To use this specific promotion, plan your visit for a weekday instead of Saturday.",
      "The supplied listing only gives Saturday hours, so check with the bakery for weekday opening times.",
    ].join(" ");
    const draft = vi.fn().mockResolvedValue({ status: "supported", answer, factIds: ["hours", "offer-1"], followUp: null });
    const review = vi.fn().mockResolvedValue({ approved: true });
    await expect(runCustomerTool({ ...visit, question: "Explain how the deal works with the Saturday hours." }, [bakery], draft, review))
      .resolves.toMatchObject({ answer });
    const draftInstructions = draft.mock.calls[0][0] as string;
    expect(draftInstructions).toContain("This question asks for an explanation. Write 5–6 complete sentences");
    expect(draftInstructions).not.toContain("2–3 sentences");
    expect(draftInstructions).toContain("Count only the sentences in answer");
  });

  it("returns a question for the business when the answer cannot be confirmed", async () => {
    const writer = vi.fn().mockResolvedValue({ status: "unconfirmed", answer: "The listing doesn't give an inventory count.", factIds: [], followUp: "Are croissants available today?" });
    const review = vi.fn().mockResolvedValue({ approved: true });
    await expect(runCustomerTool({ ...visit, question: "Are croissants available?" }, [bakery], writer, review))
      .resolves.toMatchObject({ status: "unconfirmed", facts: [], followUp: "Are croissants available today?" });
  });
});
