import { afterEach, expect, it, vi } from "vitest";

import { reviewImages, type ImageCandidate } from "@/lib/server/places/image-review";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const business = { name: "Elm Pharmacy", address: "10 Elm Street, Montclair, NJ", source: "https://elm.example" };
const images: ImageCandidate[] = [
  { url: "https://elm.example/store.jpg", type: "image/jpeg", kind: "photo", image: Buffer.from("store bytes") },
  { url: "https://elm.example/logo.png", type: "image/png", kind: "logo", image: Buffer.from("logo bytes") },
];

it("sends actual image bytes and returns only sourced image URLs", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    candidates: [{ content: { parts: [{ text: '{"photo":0,"logo":1}' }] } }],
  }));
  await expect(reviewImages(business, images, request)).resolves.toEqual({
    photo: images[0]?.url, logo: images[1]?.url,
  });
  const payload = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(payload.contents[0].parts[2].inlineData.data).toBe(Buffer.from("logo bytes").toString("base64"));
});

it("discards a mismatched kind and an index outside the candidate list", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    candidates: [{ content: { parts: [{ text: '{"photo":1,"logo":99}' }] } }],
  }));
  await expect(reviewImages(business, images, request)).resolves.toEqual({ photo: undefined, logo: undefined });
});

it("tries the next Gemini key when one has reached its limit", async () => {
  vi.stubEnv("GEMINI_API_KEY", "first-key");
  vi.stubEnv("GEMINI_API_KEY_2", "second-key");
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: '{"photo":0,"logo":null}' }] } }] }));
  await expect(reviewImages(business, images, request)).resolves.toEqual({ photo: images[0]?.url, logo: undefined });
  expect(request.mock.calls.map(([, init]) => new Headers(init?.headers).get("x-goog-api-key"))).toEqual(["first-key", "second-key"]);
});
