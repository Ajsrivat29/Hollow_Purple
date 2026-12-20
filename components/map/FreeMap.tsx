"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { AttributionControl, Map, Marker, NavigationControl, useMap } from "@vis.gl/react-maplibre";
import * as maplibregl from "maplibre-gl";
import { memo, useEffect, useRef } from "react";

import { CategoryIcon, cn } from "@/components/ui";
import { TOWN_BY_ID } from "@/config/towns";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { Bounds, PlaceSummary, TownId } from "@/lib/types";

// MapLibre 6 runs its tile parsing in a worker whose URL the bundler must resolve.
maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());

/** OpenFreeMap: free vector tiles built from OpenStreetMap, no key or sign-up. */
const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/positron";
const DARK_STYLE = "https://tiles.openfreemap.org/styles/dark";

interface Props {
  places: PlaceSummary[];
  town: TownId;
  highlightedId: string | null;
  /** Bumped when the map becomes visible (mobile toggle) so it can re-fit. */
  visibleVersion: number;
  onMarkerClick: (id: string) => void;
  onMarkerHover: (id: string | null) => void;
  onFail: () => void;
}

const toLngLatBounds = (b: Bounds): [[number, number], [number, number]] => [
  [b.low.lng, b.low.lat],
  [b.high.lng, b.high.lat],
];

function FitToResults({ places, town, visibleVersion }: Pick<Props, "places" | "town" | "visibleVersion">) {
  const { current: map } = useMap();
  const idsKey = places.map((p) => p.id).join("|");

  useEffect(() => {
    if (!map) return;
    const div = map.getContainer();
    if (!div.offsetWidth || !div.offsetHeight) return; // hidden (mobile list view)
    map.resize();
    if (places.length === 0) {
      map.fitBounds(toLngLatBounds(TOWN_BY_ID[town].bounds), { padding: 24 });
      return;
    }
    if (places.length === 1) {
      map.easeTo({ center: places[0].location, zoom: 15 });
      return;
    }
    const lats = places.map((p) => p.location.lat);
    const lngs = places.map((p) => p.location.lng);
    const padding = Math.min(56, Math.floor(Math.min(div.offsetHeight, div.offsetWidth) / 5));
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding, maxZoom: 16 },
    );
    // idsKey captures the set of places; avoid refitting when only hover state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, idsKey, town, visibleVersion]);

  return null;
}

const PlaceMarker = memo(function PlaceMarker({
  place,
  highlighted,
  onClick,
  onHover,
}: {
  place: PlaceSummary;
  highlighted: boolean;
  onClick: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  return (
    <Marker
      longitude={place.location.lng}
      latitude={place.location.lat}
      anchor="bottom"
      style={{ zIndex: highlighted ? 3 : place.offer ? 2 : 1 }}
    >
      <button
        type="button"
        onClick={() => onClick(place.id)}
        onMouseEnter={() => onHover(place.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(place.id)}
        onBlur={() => onHover(null)}
        aria-label={`${place.name}${place.offer ? ", has an offer" : ""}`}
        title={place.name}
        className={cn(
          "relative flex cursor-pointer flex-col items-center outline-none",
          "origin-bottom transition-transform duration-200 ease-out focus-visible:scale-110",
          highlighted && "scale-125",
        )}
      >
        <span
          className={cn(
            "flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 text-xs font-semibold shadow-float transition-colors duration-200",
            highlighted ? "border-transparent bg-accent text-accent-fg" : "border-line bg-surface text-fg",
          )}
        >
          {place.rating !== null ? (
            // Only demo data has ratings on this map.
            `★ ${place.rating.toFixed(1)}`
          ) : (
            <CategoryIcon category={place.categoryId} className="size-3.5" />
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
    </Marker>
  );
});

export function FreeMap({ places, town, highlightedId, visibleVersion, onMarkerClick, onMarkerHover, onFail }: Props) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const loaded = useRef(false);

  return (
    <Map
      mapLib={maplibregl}
      initialViewState={{ bounds: toLngLatBounds(TOWN_BY_ID[town].bounds), fitBoundsOptions: { padding: 24 } }}
      mapStyle={dark ? DARK_STYLE : LIGHT_STYLE}
      style={{ width: "100%", height: "100%" }}
      dragRotate={false}
      pitchWithRotate={false}
      touchPitch={false}
      attributionControl={false}
      onLoad={() => (loaded.current = true)}
      onError={(e) => {
        // Individual tile errors are harmless; only give up if the map never starts.
        if (!loaded.current && !("sourceId" in e)) onFail();
      }}
    >
      <NavigationControl position="top-right" showCompass={false} />
      {/* Top corner: the mobile List button sits over the bottom of the map. */}
      <AttributionControl position="top-left" compact />
      <FitToResults places={places} town={town} visibleVersion={visibleVersion} />
      {places.map((p) => (
        <PlaceMarker
          key={p.id}
          place={p}
          highlighted={highlightedId === p.id}
          onClick={onMarkerClick}
          onHover={onMarkerHover}
        />
      ))}
    </Map>
  );
}
