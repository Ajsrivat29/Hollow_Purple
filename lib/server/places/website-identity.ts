import type { OsmPlace } from "./osm-normalize";

export const identityText = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The usual short forms, so "38 South Livingston Avenue" and "38 S Livingston Ave" are one address. */
const SHORT = new Map(Object.entries({
  avenue: "ave", street: "st", road: "rd", boulevard: "blvd", drive: "dr", place: "pl", lane: "ln", court: "ct",
  highway: "hwy", route: "rt", parkway: "pkwy", turnpike: "tpke", north: "n", south: "s", east: "e", west: "w", mount: "mt",
}));
/** Whole words only, so a shortened "st" never matches the start of "stadium". */
const addressWords = (text: string) =>
  ` ${(text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => SHORT.get(word) ?? word).join(" ")} `;

export function provesLocation(text: string, place: Pick<OsmPlace, "address" | "phone">): boolean {
  const street = place.address.split(",")[0] ?? "";
  const streetKey = identityText(street);
  const phone = (place.phone ?? "").replace(/\D/g, "").slice(-10);
  return (/^\d/.test(street) && streetKey.length >= 7 && (identityText(text).includes(streetKey) || addressWords(text).includes(addressWords(street)))) ||
    (phone.length === 10 && text.replace(/[^\d\s()+.-]/g, "|").split("|").some((part) => part.replace(/\D/g, "").includes(phone)));
}
