"use client";

import dynamic from "next/dynamic";
import { MapPinned, RotateCw } from "lucide-react";
import { useState } from "react";

import { GoogleMap } from "@/components/map/GoogleMap";
import { MapErrorBoundary } from "@/components/map/MapErrorBoundary";
import type { DataSource, PlaceSummary, TownId } from "@/lib/types";

const Placeholder = () => <div className="size-full animate-shimmer bg-surface-2" />;

function MapUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 bg-surface-2 p-6 text-center">
      <MapPinned className="size-8 text-accent" aria-hidden="true" />
      <p className="font-semibold text-fg">The map couldn’t load</p>
      <p className="max-w-xs text-sm text-muted">You can still open listings and get directions from the results.</p>
      <button type="button" onClick={onRetry} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium hover:border-accent">
        <RotateCw className="size-3.5" aria-hidden="true" /> Retry map
      </button>
    </div>
  );
}

/** MapLibre needs the browser (WebGL), so it only loads there. */
const FreeMap = dynamic(() => import("@/components/map/FreeMap").then((m) => m.FreeMap), {
  ssr: false,
  loading: Placeholder,
});

interface Props {
  /** Where the listings came from; null until the first answer arrives. */
  source: DataSource | null;
  places: PlaceSummary[];
  town: TownId;
  highlightedId: string | null;
  visibleVersion: number;
  onMarkerClick: (id: string) => void;
  onMarkerHover: (id: string | null) => void;
  onGoogleFail: () => void;
}

/** Google listings go on the Google map. Everything else uses the free map. */
export function PlacesMap({ source, onGoogleFail, ...props }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [tileFailed, setTileFailed] = useState(false);
  function retry() {
    setTileFailed(false);
    setAttempt((value) => value + 1);
  }

  if (!source) return <Placeholder />;
  if (source === "google") {
    return (
      <MapErrorBoundary onError={onGoogleFail}>
        <GoogleMap {...props} onFail={onGoogleFail} />
      </MapErrorBoundary>
    );
  }
  const fallback = <MapUnavailable onRetry={retry} />;
  if (tileFailed) return fallback;
  return (
    <MapErrorBoundary key={attempt} fallback={fallback}>
      <FreeMap {...props} onFail={() => setTileFailed(true)} />
    </MapErrorBoundary>
  );
}
