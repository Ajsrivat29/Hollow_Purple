import { ExternalLink } from "lucide-react";

import type { PlaceSummary } from "@/lib/types";
import { yelpSearchUrl } from "@/lib/yelp-reviews";

interface Props {
  place: Pick<PlaceSummary, "name" | "locality">;
  className: string;
  iconClassName: string;
}

export function YelpLink({ place, className, iconClassName }: Props) {
  return (
    <a
      href={yelpSearchUrl(place.name, place.locality)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${place.name} on Yelp (opens in a new tab)`}
      className={className}
    >
      <ExternalLink className={iconClassName} aria-hidden="true" />
      Yelp
    </a>
  );
}
