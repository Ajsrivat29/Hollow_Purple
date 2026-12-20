"use client";

import { APIProvider, Map, useMap } from "@vis.gl/react-google-maps";
import { memo, useEffect } from "react";

import { HtmlMarker } from "@/components/map/HtmlMarker";
import { DARK_MAP_STYLE, LIGHT_MAP_STYLE } from "@/components/map/mapStyles";
import { cn } from "@/components/ui";
import { TOWN_BY_ID } from "@/config/towns";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { PlaceSummary, TownId } from "@/lib/types";

const BROWSER_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY?.trim() ?? "";
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || undefined;

interface Props {
  places: PlaceSummary[];
  town: TownId;
  highlightedId: string | null;
  /** Bumped when the map becomes visible (mobile toggle) so it can re-fit. */
  visibleVersion: number;
  onMarkerClick: (id: string) => void;
  onMarkerHover: (id: string | null) => void;
  /** The script didn't load, or Google rejected the key or its limit. */
  onFail: () => void;
}

function FitToResults({ places, town, visibleVersion }: Pick<Props, "places" | "town" | "visibleVersion">) {
  const map = useMap();
  const idsKey = places.map((p) => p.id).join("|");

  useEffect(() => {
    if (!map) return;
    const div = map.getDiv();
    // No div once Google has rejected the key; no size while hidden (mobile list view).
    if (!div?.offsetWidth || !div.offsetHeight) return;
    if (places.length === 0) {
      const b = TOWN_BY_ID[town].bounds;
      map.fitBounds({ south: b.low.lat, west: b.low.lng, north: b.high.lat, east: b.high.lng }, 24);
      return;
    }
    if (places.length === 1) {
      map.panTo(places[0].location);
      map.setZoom(15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const p of places) bounds.extend(p.location);
    map.fitBounds(bounds, { top: 72, right: 56, bottom: 56, left: 56 });
    // idsKey captures the set of places; avoid refitting when only hover state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, idsKey, town, visibleVersion]);

  return null;
}

const Marker = memo(function Marker({
  place,
  highlighted,
  zIndex,
  onClick,
  onHover,
}: {
  place: PlaceSummary;
  highlighted: boolean;
  zIndex: number;
  onClick: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  return (
    <HtmlMarker position={place.location} zIndex={highlighted ? 10_000 : zIndex}>
      <button
        type="button"
        onClick={() => onClick(place.id)}
        onMouseEnter={() => onHover(place.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(place.id)}
        onBlur={() => onHover(null)}
        aria-label={`${place.name}${place.rating ? `, rated ${place.rating}` : ""}${place.offer ? ", has an offer" : ""}`}
        className={cn(
          "relative flex -translate-x-1/2 -translate-y-full cursor-pointer flex-col items-center outline-none",
          "transition-transform duration-200 ease-out focus-visible:scale-110",
          highlighted && "scale-115",
        )}
      >
        <span
          className={cn(
            "flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap shadow-float transition-colors duration-200",
            highlighted ? "border-transparent bg-accent text-accent-fg" : "border-line bg-surface text-fg",
          )}
        >
          {place.rating !== null ? (
            <>
              <span aria-hidden="true" className={highlighted ? "" : "text-muted"}>
                ★
              </span>
              {place.rating.toFixed(1)}
            </>
          ) : (
            <span className="size-1.5 rounded-full bg-current" />
          )}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "-mt-1 size-2.5 rotate-45 border-r border-b transition-colors duration-200",
            highlighted ? "border-transparent bg-accent" : "border-line bg-surface",
          )}
        />
        {place.offer && (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-surface bg-accent"
          />
        )}
      </button>
    </HtmlMarker>
  );
});

export function GoogleMap({ places, town, highlightedId, visibleVersion, onMarkerClick, onMarkerHover, onFail }: Props) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");

  // Google calls this global when it rejects the key.
  useEffect(() => {
    const w = window as typeof window & { gm_authFailure?: () => void };
    w.gm_authFailure = onFail;
    return () => {
      delete w.gm_authFailure;
    };
  }, [onFail]);

  const b = TOWN_BY_ID[town].bounds;
  // Higher-rated places draw on top when markers overlap.
  const zFor = (p: PlaceSummary) => Math.round((p.rating ?? 0) * 100);

  return (
    <APIProvider apiKey={BROWSER_KEY} onError={onFail}>
      <Map
        key={MAP_ID ? (dark ? "dark" : "light") : "inline"}
        mapId={MAP_ID}
        colorScheme={MAP_ID ? (dark ? "DARK" : "LIGHT") : undefined}
        styles={MAP_ID ? undefined : dark ? DARK_MAP_STYLE : LIGHT_MAP_STYLE}
        defaultBounds={{ south: b.low.lat, west: b.low.lng, north: b.high.lat, east: b.high.lng }}
        backgroundColor={dark ? "#1d1d1f" : "#f5f5f7"}
        disableDefaultUI
        zoomControl
        clickableIcons={false}
        gestureHandling="greedy"
        className="size-full"
      >
        <FitToResults places={places} town={town} visibleVersion={visibleVersion} />
        {places.map((p) => (
          <Marker
            key={p.id}
            place={p}
            zIndex={zFor(p)}
            highlighted={highlightedId === p.id}
            onClick={onMarkerClick}
            onHover={onMarkerHover}
          />
        ))}
      </Map>
    </APIProvider>
  );
}
