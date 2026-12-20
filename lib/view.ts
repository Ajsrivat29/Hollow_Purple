import type { ViewOptions } from "@/lib/types";

/** Applies "Show chains" and "Has offers", counting what each one left out. */
export function applyView<T>(
  list: T[],
  view: Pick<ViewOptions, "showChains" | "hasOffers">,
  isChain: (item: T) => boolean,
  hasOffer: (item: T) => boolean,
) {
  const unchained = view.showChains ? list : list.filter((p) => !isChain(p));
  const kept = view.hasOffers ? unchained.filter(hasOffer) : unchained;
  return { kept, hiddenChains: list.length - unchained.length, hiddenNoOffer: unchained.length - kept.length };
}
