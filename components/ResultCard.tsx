"use client";

import { ArrowUpRight, Check, LocateFixed, Navigation, Phone, Globe, MapPin, Plus, Tag } from "lucide-react";
import { memo, useId } from "react";

import { reportClick } from "@/components/reportClick";
import { PlaceImage } from "@/components/PlaceImage";
import { CardSiteAction, siteOffer } from "@/components/SiteCta";
import { OwnerToolsLink } from "@/components/OwnerToolsLink";
import { YelpLink } from "@/components/YelpLink";
import { CategoryIcon, cn, Stars } from "@/components/ui";
import { arrivalCheck } from "@/lib/arrival";
import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";
import { categoryLabel, directionsUrl, formatCount, openStatus, priceLabel, PRICE_NAMES, telHref } from "@/lib/format";
import { estimateTrip, tripSummary } from "@/lib/geo";
import { isLowConfidence } from "@/lib/sort";
import type { LatLng, PlaceSummary } from "@/lib/types";

interface Props {
  place: PlaceSummary;
  index: number;
  highlighted: boolean;
  onOpen: (id: string) => void;
  onHover: (id: string | null) => void;
  visitPlanned?: boolean;
  /** The visitor's location, while "Near me" is on. */
  near?: LatLng;
  inRoute?: boolean;
  routeFull?: boolean;
  onRouteToggle?: (place: PlaceSummary) => void;
}

const actionClass =
  "relative z-10 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-muted transition-colors hover:bg-surface-2 hover:text-fg";
const thumbnailClass = "h-[84px] w-[68px] shrink-0 rounded-[10px] sm:h-[114px] sm:w-[106px]";

export const ResultCard = memo(function ResultCard({ place, index, highlighted, onOpen, onHover, visitPlanned, near, inRoute, routeFull, onRouteToggle }: Props) {
  const status = openStatus(place.open);
  const trip = near ? estimateTrip(near, place.location) : null;
  // A planned visit is about another time, so "when you arrive" would not apply.
  const arrival = trip && !visitPlanned && !place.temporarilyClosed ? arrivalCheck(place.open, trip.driveMinutes) : null;
  const label = categoryLabel(place);
  const price = priceLabel(place.priceLevel);
  const free = DIRECTORY_PLACE_ID.test(place.id);
  const showYelp = free && !place.isChain;
  const websiteOffer = siteOffer(place);
  const headingId = useId();

  return (
    <article
      id={`card-${place.id}`}
      aria-labelledby={headingId}
      onMouseEnter={() => onHover(place.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(place.id)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onHover(null);
      }}
      style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
      className={cn(
        "group relative flex animate-fade-up gap-3 rounded-2xl border bg-surface p-3 sm:gap-4 sm:p-4",
        "transition-[box-shadow,border-color] duration-200 ease-out hover:border-line-strong hover:shadow-lift",
        highlighted ? "border-accent shadow-lift ring-1 ring-accent" : "border-line shadow-soft",
      )}
    >
      <PlaceImage
        photo={place.photo}
        logo={place.logo}
        thumbnailId={place.id}
        width={480}
        alt={place.name}
        eager={index < 3}
        className={thumbnailClass}
        showAttribution
        fallback={<div className={cn(thumbnailClass, "grid place-items-center border border-line bg-[linear-gradient(145deg,var(--surface-2),var(--accent-soft))] text-accent")} aria-hidden="true">
          <CategoryIcon category={place.categoryId} className="size-7 sm:size-8" />
        </div>}
      />

      <div className="flex min-w-0 flex-1 flex-col sm:pt-0.5">
        <div className="flex items-start gap-2">
          <h3 id={headingId} className="min-w-0 flex-1 font-display text-lg leading-tight font-semibold tracking-[-0.035em] sm:text-[1.35rem]">
            {/* Stretched button: the whole card opens details; inner links sit above it. */}
            <button
              type="button"
              onClick={() => onOpen(place.id)}
              className="text-left wrap-anywhere outline-none hover:text-accent after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
            >
              {place.name}
            </button>
          </h3>
          {place.offer && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              <Tag className="size-3" aria-hidden="true" />
              Offer
            </span>
          )}
          <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-clay" aria-hidden="true" />
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted">
          {free ? null : place.rating !== null ? (
            <span className="inline-flex items-center gap-1.5">
              <Stars rating={place.rating} size={13} />
              <span className="font-semibold text-fg">{place.rating.toFixed(1)}</span>
              <span>
                ({formatCount(place.reviewCount)}
                <span className="sr-only"> reviews</span>)
              </span>
              <span className="sr-only">{`Rated ${place.rating} out of 5`}</span>
            </span>
          ) : (
            <span>No ratings yet</span>
          )}
          {price && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <span aria-hidden="true">{price}</span>
                <span className="sr-only">{PRICE_NAMES[place.priceLevel!]}</span>
              </span>
            </>
          )}
          {label && (
            <>
              {!free && <span aria-hidden="true">·</span>}
              <span className="truncate">{label}</span>
            </>
          )}
        </div>

        {place.address && <p className="mt-1 flex min-w-0 items-start gap-1.5 text-[13px] text-muted">
          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="line-clamp-2">{place.address}</span>
        </p>}
        {trip && <p className="mt-1 flex items-start gap-1.5 text-[13px] font-medium text-fg" title="Estimated from straight-line distance">
          <LocateFixed className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span>{tripSummary(trip)}</span>
        </p>}

        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px]">
          {place.temporarilyClosed ? (
            <span className="font-medium text-danger">Temporarily closed</span>
          ) : visitPlanned ? (
            <span className="font-medium text-accent">Open at visit time</span>
          ) : status ? (
            <>
              <span className={cn("font-medium", status.isOpen ? "text-accent" : "text-danger")}>{status.label}</span>
              {status.detail && <span className="text-muted">{status.detail}</span>}
            </>
          ) : (
            <span className="text-muted">Hours unavailable</span>
          )}
          {arrival && (
            <span className={cn("rounded-full px-2 py-px text-[11px] font-semibold", arrival.tone === "good" ? "bg-accent-soft text-accent" : "bg-surface-2 text-danger")}
              title={arrival.detail ? `${arrival.detail}. Based on an estimated drive.` : "Based on an estimated drive"}>
              {arrival.label}
            </span>
          )}
          {place.rating !== null && isLowConfidence(place) && (
            <span className="rounded-full bg-surface-2 px-2 py-px text-[11px] text-muted">Few reviews</span>
          )}
          {place.isChain && (
            <span className="rounded-full bg-surface-2 px-2 py-px text-[11px] text-muted">Chain</span>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap gap-x-1 gap-y-0.5 border-t border-line pt-1.5">
          <a
            href={directionsUrl(place)}
            onClick={() => reportClick(place.id, "directions")}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(actionClass, "text-accent")}
            aria-label={`Directions to ${place.name} (opens Google Maps)`}
          >
            <Navigation className="size-3.5" aria-hidden="true" />
            Directions
          </a>
          {place.phone && (
            <a href={telHref(place.phone)} onClick={() => reportClick(place.id, "call")} className={actionClass} aria-label={`Call ${place.name} at ${place.phone}`}>
              <Phone className="size-3.5" aria-hidden="true" />
              Call
            </a>
          )}
          {(websiteOffer || showYelp) && (
            <div className="flex min-w-0 flex-wrap gap-x-1 gap-y-0.5">
              {websiteOffer === "own" && place.website ? (
                <a
                  href={place.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={actionClass}
                  aria-label={`${place.name} website (opens in a new tab)`}
                >
                  <Globe className="size-3.5" aria-hidden="true" />
                  Website
                </a>
              ) : <CardSiteAction place={place} className={actionClass} />}
              {showYelp && <YelpLink place={place} className={actionClass} iconClassName="size-3.5" />}
            </div>
          )}
          {free && !place.isChain && <OwnerToolsLink className={actionClass} name={place.name} icon />}
          {onRouteToggle && (
            <button
              type="button"
              className={cn(actionClass, "text-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50", inRoute && "bg-accent-soft")}
              disabled={routeFull && !inRoute}
              aria-label={inRoute ? `Remove ${place.name} from route` : `Add ${place.name} to route`}
              aria-pressed={!!inRoute}
              onClick={() => onRouteToggle(place)}
            >
              {inRoute ? <Check className="size-3.5" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
              {inRoute ? "Added" : "Add stop"}
            </button>
          )}
        </div>
      </div>
    </article>
  );
});

export function ResultCardSkeleton({ index = 0 }: { index?: number }) {
  return (
    <div
      className="flex animate-fade-in gap-3 rounded-2xl border border-line bg-surface p-3 shadow-soft sm:gap-4 sm:p-4"
      style={{ animationDelay: `${index * 60}ms` }}
      aria-hidden="true"
    >
      <div className={cn(thumbnailClass, "animate-shimmer bg-surface-2")} />
      <div className="flex flex-1 animate-shimmer flex-col gap-2.5 py-1">
        <div className="h-4.5 w-2/3 rounded-full bg-surface-2" />
        <div className="h-3 w-1/2 rounded-full bg-surface-2" />
        <div className="h-3 w-3/5 rounded-full bg-surface-2" />
        <div className="mt-auto flex gap-1.5">
          <div className="h-8 w-24 rounded-full bg-surface-2" />
          <div className="h-8 w-20 rounded-full bg-surface-2" />
        </div>
      </div>
    </div>
  );
}
