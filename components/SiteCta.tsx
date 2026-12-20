import { Globe, Sparkles } from "lucide-react";
import Link from "next/link";

import { cn } from "@/components/ui";
import type { PlaceSummary } from "@/lib/types";

type Listing = Pick<PlaceSummary, "id" | "name" | "website" | "canOfferSiteCreation">;

/**
 * What a listing shows about websites:
 *  - "visit": the owner published a free site here; link to it
 *  - "own":   the business already has its own website
 *  - "get":   the server says this business may be invited to set one up
 *  - null:    nothing to show
 */
export type SiteOffer = "visit" | "own" | "get" | null;

export function siteOffer(place: Pick<Listing, "website" | "canOfferSiteCreation">): SiteOffer {
  // Pages published here are the only relative web addresses: listings' own are always absolute.
  if (place.website) return place.website.startsWith("/b/") ? "visit" : "own";
  return place.canOfferSiteCreation === true ? "get" : null;
}

/** For a card's row of pill buttons. Renders nothing when there is nothing to offer. */
export function CardSiteAction({ place, className }: { place: Listing; className: string }) {
  const offer = siteOffer(place);
  if (offer === "visit" && place.website) {
    return (
      <a href={place.website} target="_blank" rel="noopener noreferrer" className={className} aria-label={`${place.name} website (opens in a new tab)`}>
        <Globe className="size-3.5" aria-hidden="true" />
        Visit website
      </a>
    );
  }
  if (offer === "get") {
    return (
      <Link
        href={`/build/${place.id}`}
        className={cn(className, "border-accent/40 text-accent hover:border-accent hover:bg-accent-soft")}
        aria-label={`Get a free website for ${place.name}`}
      >
        <Sparkles className="size-3.5" aria-hidden="true" />
        Get a free website
      </Link>
    );
  }
  return null;
}

/** A note under the detail sheet's buttons for businesses with no website. */
export function SheetSiteNote({ place }: { place: Listing }) {
  if (siteOffer(place) !== "get") return null;
  return (
    <p className="mt-3 rounded-2xl bg-accent-soft px-4 py-3 text-[14px] leading-snug text-fg">
      <Sparkles className="mr-1.5 inline size-4 text-accent" aria-hidden="true" />
      <strong className="font-semibold">Own {place.name}?</strong> Get a free one-page website in minutes.{" "}
      <Link href={`/build/${place.id}`} className="font-semibold text-accent underline underline-offset-2">
        Start here
      </Link>
      .
    </p>
  );
}
