import { describe, expect, it, vi } from "vitest";

import { createToolModels } from "@/lib/server/ai/interactive";
import { createAiClient } from "@/lib/server/ai/providers";
import { runBusinessTool } from "@/lib/server/business-tools";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { ALL_KEYS, fakeProviders, testClientOptions } from "./helpers/fake-ai";

const cafe: OsmPlace = {
  id: "osm-node-1", name: "Oak Street Café", fullAddress: "10 Oak Street, Millburn, NJ", address: "10 Oak Street, Millburn",
  location: { lat: 40.724, lng: -74.303 }, types: ["amenity=cafe"], typeLabel: "Café", locality: "Millburn", towns: ["millburn"],
  schedule: null, hoursText: null, phone: null, website: null, mapsUrl: null, summary: null, isChain: false, searchText: "oak street cafe",
};
const bookshop: OsmPlace = {
  ...cafe, id: "osm-node-2", name: "Maple Books", typeLabel: "Bookstore", fullAddress: "14 Oak Street, Millburn, NJ",
  location: { lat: 40.725, lng: -74.303 },
};
const promotion = {
  tool: "promotion" as const, businessId: cafe.id, offer: "$2 off any latte",
  availability: "Tuesdays, 2–4 pm", restrictions: "In-store only, one per customer",
};

describe("business tools", () => {
  it("uses two free model jobs and keeps the owner's exact promotion terms in the result", async () => {
    const fake = fakeProviders((call) => (call.system.includes("claims reviewer")
      ? { json: { approved: true } }
      : { json: { headline: "A little café break", intro: "Take a moment for a latte at Oak Street Café." } }));
    const reserve = vi.fn();
    const { draft, review } = createToolModels(createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options), reserve);

    const result = await runBusinessTool(promotion, cafe, [], draft, review);
    expect(result).toMatchObject({ tool: "promotion", post: expect.stringContaining(
      "Offer: $2 off any latte\nWhen: Tuesdays, 2–4 pm\nTerms: In-store only, one per customer",
    ) });
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(fake.calls.map((c) => c.provider)).toEqual(["groq", "gemini"]);
  });

  it("withholds a draft rejected by the reviewer", async () => {
    const model = vi.fn().mockResolvedValueOnce({ headline: "Free lattes", intro: "Get one whenever you want." })
      .mockResolvedValueOnce({ approved: false });
    await expect(runBusinessTool(promotion, cafe, [], model)).rejects.toMatchObject({ code: "CHECKS_FAILED" });
  });

  it("returns the matched business's real directory details and excludes chains, peers and distant candidates", async () => {
    const model = vi.fn().mockResolvedValueOnce({
      candidateId: bookshop.id, idea: "Try an afternoon reading hour with coffee and a book display.",
      pitch: "Would you be interested in trying an afternoon reading hour together?",
    }).mockResolvedValueOnce({ approved: true });
    const places = [cafe, bookshop, { ...cafe, id: "osm-node-3", name: "Nearby Café" },
      { ...bookshop, id: "osm-node-4", name: "National Books", isChain: true },
      { ...bookshop, id: "osm-node-5", name: "Distant Books", location: { lat: 40.9, lng: -74.303 } }];
    const result = await runBusinessTool({ tool: "partner", goal: "weekday", businessId: cafe.id }, cafe, places, model);
    expect(result).toMatchObject({ tool: "partner", partner: { name: bookshop.name, address: bookshop.fullAddress, meters: 111 } });
    expect(model.mock.calls[0][1].candidates).toEqual([{ id: bookshop.id, name: bookshop.name, category: "Bookstore", meters: 111 }]);
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("blocks a fabricated candidate before paying for a review", async () => {
    const model = vi.fn().mockResolvedValueOnce({ candidateId: "osm-node-999", idea: "A reading hour", pitch: "Could we collaborate?" });
    await expect(runBusinessTool({ tool: "partner", goal: "weekday", businessId: cafe.id }, cafe, [bookshop], model))
      .rejects.toMatchObject({ code: "CHECKS_FAILED" });
    expect(model).toHaveBeenCalledTimes(1);
  });
});
