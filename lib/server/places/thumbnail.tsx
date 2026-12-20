import "server-only";

import { ImageResponse } from "next/og";

import { TtlCache } from "@/lib/server/cache";
import type { CategoryId } from "@/lib/types";

type Palette = { background: string; light: string; ink: string };

const sage: Palette = { background: "#d8e5d6", light: "#eef5e9", ink: "#244d39" };
const amber: Palette = { background: "#ecd9b9", light: "#f8eedc", ink: "#62421f" };
const blue: Palette = { background: "#d5e3e7", light: "#eaf3f4", ink: "#284b60" };
const mauve: Palette = { background: "#e7dce8", light: "#f3ebf4", ink: "#583a5e" };
const clay: Palette = { background: "#ecd6c8", light: "#f7eae3", ink: "#743d2f" };
const palettes: Record<CategoryId, Palette> = {
  all: sage,
  cafes: amber,
  doctors: blue,
  groceries: sage,
  hospitals: blue,
  pharmacies: blue,
  restaurants: clay,
  retail: mauve,
  salons: mauve,
  services: sage,
};

// Only use characters covered by the built-in font so rendering stays offline.
function monogram(name: string): string {
  const words = name.normalize("NFKD").replace(/\p{M}/gu, "").match(/[A-Za-z0-9]+/g) ?? [];
  const initials = words[0]?.toLowerCase() === "the" && words.length > 1 ? words.slice(1) : words;
  return initials.slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "EL";
}

const size = 192;
const thumbnails = new TtlCache<Promise<ArrayBuffer>>(24 * 60 * 60_000, 256);

export function renderPlaceThumbnail(name: string, category: CategoryId | null): Promise<ArrayBuffer> {
  const initials = monogram(name);
  const { background, light, ink } = palettes[category ?? "all"];
  return thumbnails.wrap(`${background}:${initials}`, () => new ImageResponse(
    <div style={{
      display: "flex", width: size, height: size, alignItems: "center", justifyContent: "center",
      backgroundColor: background, backgroundImage: `linear-gradient(145deg, ${light}, ${background})`,
    }}>
      <div style={{
        display: "flex", width: 132, height: 132, alignItems: "center", justifyContent: "center",
        borderRadius: 33, border: `2px solid ${ink}38`, backgroundColor: `${light}c0`,
      }}>
        <span style={{ color: ink, fontSize: 69, fontWeight: 800, lineHeight: 1, letterSpacing: -2 }}>
          {initials}
        </span>
      </div>
    </div>,
    { width: size, height: size },
  ).arrayBuffer());
}
