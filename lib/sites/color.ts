/** WCAG 2.x contrast helpers. Pure, no server-only imports. */

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** 1 (identical) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const AA_TEXT = 4.5;

/** White or near-black, whichever reads better on `background`. */
export function readableOn(background: string): string {
  return contrastRatio("#ffffff", background) >= contrastRatio("#14110f", background) ? "#ffffff" : "#14110f";
}

/** `share` of `a` mixed over `b` (what CSS color-mix does for the hero gradient's start). */
export function mixColors(a: string, b: string, share: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([0, 1, 2].map((i) => x[i] * share + y[i] * (1 - share)) as [number, number, number]);
}

/** How much of the accent tints the top of the hero. Must match the CSS in render.ts. */
export const HERO_TINT = 0.09;

/**
 * Darkens an owner's brand colour until it passes AA as text on the page
 * background AND on the slightly tinted hero, and until the page's own text
 * colours still read on that tint. Returns the colour unchanged if it passes.
 */
export function fitAccent(accent: string, background: string, foregrounds: string[] = []): string {
  const passes = (c: string) => {
    const tint = mixColors(c, background, HERO_TINT);
    return (
      contrastRatio(c, background) >= AA_TEXT &&
      contrastRatio(c, tint) >= AA_TEXT &&
      foregrounds.every((f) => contrastRatio(f, tint) >= AA_TEXT)
    );
  };
  let [r, g, b] = hexToRgb(accent);
  for (let i = 0; i < 40 && !passes(rgbToHex([r, g, b])); i++) {
    r *= 0.93;
    g *= 0.93;
    b *= 0.93;
  }
  return rgbToHex([r, g, b]);
}
