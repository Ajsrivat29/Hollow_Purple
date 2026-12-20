"use client";

import { useState, type ReactNode } from "react";

import { cn } from "@/components/ui";
import { photoSrc } from "@/lib/format";
import type { PlacePhoto } from "@/lib/types";

interface Props {
  photo: PlacePhoto | null;
  logo?: PlacePhoto;
  width: number;
  alt: string;
  className?: string;
  eager?: boolean;
  showAttribution?: boolean;
  thumbnailId?: string;
  fallback?: ReactNode;
}

/** Links to original image hosts so the directory does not need to rehost the files. */
export function PlaceImage({ photo, logo, width, alt, className, eager, showAttribution, thumbnailId, fallback }: Props) {
  const [failedNames, setFailedNames] = useState<string[]>([]);
  const [loadedName, setLoadedName] = useState<string | null>(null);
  const thumbnailUrl = thumbnailId ? `/api/place/${encodeURIComponent(thumbnailId)}/thumbnail` : null;
  const thumbnail: PlacePhoto | null = thumbnailUrl ? { name: thumbnailUrl, imageUrl: thumbnailUrl, attributions: [] } : null;
  const image = [photo, logo, thumbnail].find((candidate) => candidate && !failedNames.includes(candidate.name));
  if (!image) return fallback ?? null;
  const loaded = loadedName === image.name;
  const isLogo = image === logo;
  const isThumbnail = image === thumbnail;

  return (
    <div className={cn("relative overflow-hidden", isLogo ? "bg-white" : "bg-surface-2", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- link directly to the original host */}
      <img
        key={image.name}
        src={photoSrc(image, width)}
        alt={isThumbnail ? "" : isLogo && alt ? `${alt} logo` : alt}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoadedName(image.name)}
        onError={() => setFailedNames((names) => [...names, image.name])}
        className={cn(
          "size-full transition-[opacity,transform] duration-500 ease-out",
          isLogo
            ? cn(showAttribution ? "object-contain p-2 sm:p-3" : "object-contain p-1.5", showAttribution && image.attributions.length > 0 && "pb-6 sm:pb-7")
            : isThumbnail ? "object-contain" : "object-cover",
          loaded ? "scale-100 opacity-100" : "scale-[1.02] opacity-0",
        )}
      />
      {!loaded && <div className="absolute inset-0 animate-shimmer bg-surface-2" aria-hidden="true" />}
      {showAttribution && loaded && image.attributions.length > 0 && (
        <div className="absolute inset-x-0 bottom-0 bg-black/75 px-1.5 py-0.5 text-[9px] leading-tight break-words text-white sm:text-[10px]">
          {image.attributions.map(({ displayName, uri }, index) => (
            <span key={`${displayName}-${index}`}>
              {index > 0 && ", "}
              {uri ? (
                <a href={uri} target="_blank" rel="noopener noreferrer" className="relative z-10 underline">
                  {displayName}
                </a>
              ) : displayName}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
