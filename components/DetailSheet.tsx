"use client";

import { Check, Clock, Copy, ExternalLink, Globe, LocateFixed, MapPin, Navigation, Phone, Tag, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CustomerVisitQuestion } from "@/components/CustomerAssistant";
import { GoodToKnow } from "@/components/GoodToKnow";
import { reportClick } from "@/components/reportClick";
import { PlaceImage } from "@/components/PlaceImage";
import { SheetSiteNote, siteOffer } from "@/components/SiteCta";
import { Sheet } from "@/components/Sheet";
import { OwnerToolsLink } from "@/components/OwnerToolsLink";
import { YelpLink } from "@/components/YelpLink";
import { YelpReviews } from "@/components/YelpReviews";
import { CategoryIcon, cn, GoogleMapsAttribution, OsmAttribution, Stars } from "@/components/ui";
import { usePlaceDetails } from "@/hooks/usePlaceDetails";
import { arrivalCheck } from "@/lib/arrival";
import { DIRECTORY_PLACE_ID, supportsCustomerTools } from "@/lib/directory-place-id";
import { estimateTrip, tripSummary } from "@/lib/geo";
import {
  categoryLabel,
  directionsUrl,
  formatCount,
  formatExpiry,
  openStatus,
  priceLabel,
  PRICE_NAMES,
  telHref,
  todayIndex,
  websiteHost,
} from "@/lib/format";
import type { LatLng, Offer, PlaceDetails, PlacePhoto, PlaceSummary } from "@/lib/types";

function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setStatus("Copied");
        } catch {
          setStatus("Clipboard unavailable");
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setStatus(""), 2200);
      }}
      className={cn("inline-flex items-center gap-1.5 transition-colors", className)}
      aria-label={label}
    >
      {status === "Copied" ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      <span aria-live="polite">{status || label}</span>
    </button>
  );
}

function Gallery({ place, photos }: { place: PlaceSummary; photos: PlacePhoto[] }) {
  if (!photos.length) return null;
  return (
    <div className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto" aria-label="Photos" role="region">
      {photos.map((photo, i) => (
        <figure key={photo.name} className="relative hidden w-full shrink-0 snap-center first:pl-0 has-[img]:block">
          <PlaceImage
            photo={photo}
            logo={i === 0 ? place.logo : undefined}
            thumbnailId={i === 0 ? place.id : undefined}
            width={960}
            alt={`${place.name} — photo ${i + 1} of ${photos.length}`}
            eager={i === 0}
            showAttribution
            className="aspect-[16/10] w-full"
          />
          {photos.length > 1 && (
            <span className="absolute top-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] text-white tabular-nums backdrop-blur">
              {i + 1}/{photos.length}
            </span>
          )}
        </figure>
      ))}
    </div>
  );
}

function OfferCard({ offer }: { offer: Offer | null }) {
  if (!offer) {
    return <p className="text-[15px] text-muted">No current offers from this business.</p>;
  }
  return (
    <div className="rounded-2xl border border-accent/30 bg-accent-soft p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-semibold text-fg">{offer.title}</p>
        {offer.fromOwner && (
          <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold tracking-wide text-muted uppercase">
            From the owner
          </span>
        )}
        {offer.sample && (
          <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold tracking-wide text-muted uppercase">
            Sample
          </span>
        )}
      </div>
      {offer.description && <p className="mt-1 text-sm leading-relaxed text-muted">{offer.description}</p>}
      {offer.eligibility && <p className="mt-1 text-sm text-muted">{offer.eligibility}</p>}
      {offer.locations && <p className="mt-1 text-sm text-muted">{offer.locations}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {offer.code && (
          <span className="inline-flex items-center gap-2 rounded-xl border border-dashed border-accent/50 bg-surface px-3 py-1.5">
            <code className="text-sm font-semibold tracking-wider text-fg">{offer.code}</code>
            <CopyButton text={offer.code} label="Copy" className="text-xs font-medium text-accent hover:text-accent-hover" />
          </span>
        )}
        <span className="text-xs text-muted">
          {offer.expiresAt
            ? `Ends ${formatExpiry(offer.sourceUrl ? new Date(Date.parse(offer.expiresAt) - 1).toISOString() : offer.expiresAt)}`
            : "No end date listed"}
        </span>
        {offer.sourceUrl && (
          <a href={offer.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-accent underline">
            View original offer
          </a>
        )}
        {offer.verifiedAt && <span className="text-xs text-muted">Checked {formatExpiry(offer.verifiedAt)}</span>}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line px-6 py-5">
      <h3 className="mb-3 text-[13px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

const actionBtn =
  "flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-surface-2 px-2 py-3 text-xs font-medium text-fg transition-colors hover:bg-surface-3";

function Body({ place, details, loading, error, onRetry, near, visitPlanned }: {
  near?: LatLng;
  visitPlanned?: boolean;
  place: PlaceSummary;
  details: PlaceDetails | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  // Prefer fresh details; fall back to the card data while they load.
  const p: PlaceSummary = details ?? place;
  const status = openStatus(p.open);
  const trip = near ? estimateTrip(near, p.location) : null;
  const arrival = trip && !visitPlanned && !p.temporarilyClosed ? arrivalCheck(p.open, trip.driveMinutes) : null;
  const label = categoryLabel(p);
  const price = priceLabel(p.priceLevel);
  const photos = details?.photos ?? (place.photo ? [place.photo] : []);
  const today = todayIndex();
  const free = DIRECTORY_PLACE_ID.test(p.id);
  const showYelp = free && !p.isChain;

  return (
    <>
      <Gallery place={p} photos={photos} />

      <div className="px-6 pt-5 pb-5">
        <div className="flex items-center gap-3 pr-8">
          {photos.length === 0 && (
            <PlaceImage photo={null} logo={p.logo} thumbnailId={p.id} width={192} alt={p.name} eager showAttribution
              className="size-14 shrink-0 rounded-xl sm:size-16"
              fallback={<div className="grid size-14 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent sm:size-16">
                <CategoryIcon category={p.categoryId} className="size-6" />
              </div>}
            />
          )}
          <div className="min-w-0">
            <h2 id="detail-title" className="font-display text-[2rem] leading-tight tracking-[-0.035em] text-balance wrap-anywhere">
              {p.name}
              {photos.length > 0 && <CategoryIcon category={p.categoryId} className="ml-2 inline-block size-5 align-[-0.075em] text-muted" />}
            </h2>
            <p className="mt-1 text-[15px] text-muted">
              {[label, p.locality].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px]">
          {free ? null : p.rating !== null ? (
            <span className="inline-flex items-center gap-1.5">
              <Stars rating={p.rating} size={15} />
              <span className="font-semibold">{p.rating.toFixed(1)}</span>
              <span className="text-muted">({formatCount(p.reviewCount)} reviews)</span>
            </span>
          ) : (
            <span className="text-muted">No ratings yet</span>
          )}
          {price && (
            <span className="text-muted">
              · <span aria-hidden="true">{price}</span>
              <span className="sr-only">{PRICE_NAMES[p.priceLevel!]}</span>
            </span>
          )}
        </div>

        {(status || p.temporarilyClosed) && (
          <p className="mt-1.5 text-[15px]">
            {p.temporarilyClosed ? (
              <span className="font-medium text-danger">Temporarily closed</span>
            ) : (
              status && (
                <>
                  <span className={cn("font-medium", status.isOpen ? "text-accent" : "text-danger")}>{status.label}</span>
                  {status.detail && <span className="text-muted"> · {status.detail}</span>}
                </>
              )
            )}
          </p>
        )}

        {trip && (
          <p className="mt-2 flex items-start gap-1.5 text-[15px]">
            <LocateFixed className="mt-1 size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>{tripSummary(trip)}</span>
          </p>
        )}
        {arrival && (
          <p className="mt-1 text-[15px]">
            <span className={cn("font-medium", arrival.tone === "good" ? "text-accent" : "text-danger")}>{arrival.label}</span>
            <span className="text-muted">{arrival.detail ? ` · ${arrival.detail}` : ""} · based on an estimated drive</span>
          </p>
        )}

        <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(74px,1fr))] gap-2">
          <a
            href={directionsUrl(p)}
            onClick={() => reportClick(p.id, "directions")}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-accent px-2 py-3 text-xs font-semibold text-accent-fg transition-colors hover:bg-accent-hover"
          >
            <Navigation className="size-4.5" aria-hidden="true" />
            Directions
          </a>
          {p.phone && (
            <a href={telHref(p.phone)} onClick={() => reportClick(p.id, "call")} className={actionBtn}>
              <Phone className="size-4.5" aria-hidden="true" />
              Call
            </a>
          )}
          {(p.website || showYelp) && (
            <div className={p.website && showYelp ? "col-span-2 grid grid-cols-2 gap-2" : "contents"}>
              {p.website && (
                <a href={p.website} target="_blank" rel="noopener noreferrer" className={actionBtn}>
                  <Globe className="size-4.5" aria-hidden="true" />
                  {siteOffer(p) === "visit" ? "Visit site" : "Website"}
                </a>
              )}
              {showYelp && <YelpLink place={p} className={actionBtn} iconClassName="size-4.5" />}
            </div>
          )}
          {p.mapsUrl && (
            <a href={p.mapsUrl} target="_blank" rel="noopener noreferrer" className={actionBtn}>
              <ExternalLink className="size-4.5" aria-hidden="true" />
              <span className="whitespace-nowrap">On Maps</span>
            </a>
          )}
        </div>
        {/* Both the search result and the fresh details must still allow it, so the newer "no" wins. */}
        <SheetSiteNote place={{ ...p, canOfferSiteCreation: place.canOfferSiteCreation === true && p.canOfferSiteCreation === true }} />
        {free && !p.isChain && <OwnerToolsLink name={p.name} className="mt-4 inline-block text-sm font-semibold text-accent underline-offset-4 hover:underline" />}
      </div>

      {error && <div className="border-t border-line px-6 py-4">
        <p className="text-sm text-muted" role="status">Additional details couldn’t load. {error}</p>
        <button type="button" onClick={onRetry} className="mt-2 rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-accent hover:bg-accent-soft">
          Retry details
        </button>
      </div>}

      <Section title="Offers & Deals">
        <div className="flex items-start gap-3">
          <Tag className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-3">
            {details?.offers?.length ? details.offers.map((offer, index) => (
              <OfferCard key={`${offer.sourceUrl ?? ""}-${offer.title}-${index}`} offer={offer} />
            )) : <OfferCard offer={details ? details.offer : p.offer} />}
          </div>
        </div>
      </Section>

      {supportsCustomerTools(p.id) && <div className="border-t border-line px-6 py-5">
        <CustomerVisitQuestion key={p.id} placeId={p.id} phone={p.phone} />
      </div>}

      {showYelp && (
        <div className="border-t border-line px-6 py-5">
          <YelpReviews key={p.id} place={p} />
        </div>
      )}

      {(details?.summary || loading) && (
        <Section title="About">
          {details?.summary ? (
            <p className="text-[15px] leading-relaxed text-fg">{details.summary}</p>
          ) : (
            <div className="space-y-2" aria-hidden="true">
              <div className="h-3.5 w-full animate-shimmer rounded-full bg-surface-2" />
              <div className="h-3.5 w-4/5 animate-shimmer rounded-full bg-surface-2" />
            </div>
          )}
        </Section>
      )}

      {details?.features?.length ? (
        <Section title="Good to know">
          <GoodToKnow features={details.features} sample={p.id.startsWith("demo-")} />
        </Section>
      ) : null}

      <Section title="Hours">
        {details?.hours ? (
          <ul className="space-y-1.5 text-[15px]">
            {details.hours.map((line, i) => {
              const [day, ...rest] = line.split(": ");
              return (
                <li
                  key={day}
                  className={cn("flex justify-between gap-4", i === today ? "font-semibold text-fg" : "text-muted")}
                  aria-current={i === today ? "date" : undefined}
                >
                  <span>{day}</span>
                  <span className="text-right tabular-nums">{rest.join(": ")}</span>
                </li>
              );
            })}
          </ul>
        ) : loading ? (
          <div className="space-y-2" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="h-3.5 animate-shimmer rounded-full bg-surface-2" />
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-[15px] text-muted">
            <Clock className="size-4" aria-hidden="true" />
            {details?.hoursText ? `Listed as: ${details.hoursText}` : "Hours not available"}
          </p>
        )}
      </Section>

      <Section title="Location & contact">
        <ul className="space-y-2.5 text-[15px]">
          <li className="flex gap-3">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
            <span>{p.fullAddress}</span>
          </li>
          {p.phone && (
            <li className="flex gap-3">
              <Phone className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              <a href={telHref(p.phone)} onClick={() => reportClick(p.id, "call")} className="text-accent hover:underline">
                {p.phone}
              </a>
            </li>
          )}
          {p.website && (
            <li className="flex gap-3">
              <Globe className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              <a href={p.website} target="_blank" rel="noopener noreferrer" className="truncate text-accent hover:underline">
                {siteOffer(p) === "visit" ? "Essex Local page" : websiteHost(p.website)}
              </a>
            </li>
          )}
        </ul>
      </Section>

      <footer className="space-y-2 border-t border-line px-6 pt-4 pb-8">
        {p.listingSourceUrl ? (
          <p className="text-xs text-muted">
            Details from{" "}
            <a href={p.listingSourceUrl} target="_blank" rel="noopener noreferrer" className="underline decoration-line-strong underline-offset-2 hover:text-fg">
              the business listing
            </a>.
          </p>
        ) : free ? (
          <>
            <OsmAttribution prefix="Business details from" />
            <p className="text-xs leading-relaxed text-muted">
              Listings are community-edited and may be out of date. Check the original offer for current terms.
            </p>
          </>
        ) : p.id.startsWith("demo-") ? (
          <p className="text-xs text-muted">Fictional listing for the demo.</p>
        ) : (
          <>
            <GoogleMapsAttribution prefix="Business details and ratings from" />
            <p className="text-xs leading-relaxed text-muted">
              Google doesn’t verify reviews, but checks for and removes fake content when it’s identified. Offers are
              provided by Essex Local or the business’s owner, not Google.
            </p>
          </>
        )}
        <CopyButton text={p.id} label="Copy place ID (for adding offers)" className="text-xs text-muted hover:text-fg" />
      </footer>
    </>
  );
}

export function DetailSheet({ place, near, visitPlanned, onClose }: {
  place: PlaceSummary | null;
  near?: LatLng;
  visitPlanned?: boolean;
  onClose: () => void;
}) {
  // Keep showing the last place while the sheet animates closed.
  const [last, setLast] = useState<PlaceSummary | null>(place);
  if (place && place !== last) setLast(place);
  const shown = place ?? last;
  const { details, loading, error, retry } = usePlaceDetails(place?.id ?? null);

  return (
    <Sheet open={!!place} onClose={onClose} labelledBy="detail-title">
      <button
        type="button"
        data-autofocus
        onClick={onClose}
        aria-label="Close details"
        className="glass absolute top-3 right-3 z-10 flex size-9 items-center justify-center rounded-full border border-line text-fg shadow-soft transition-transform hover:scale-105"
      >
        <X className="size-4.5" aria-hidden="true" />
      </button>
      <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-surface-3 sm:hidden" aria-hidden="true" />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {shown && (
          <Body
            place={shown}
            details={details && details.id === shown.id ? details : null}
            loading={loading}
            error={error?.message ?? null}
            onRetry={retry}
            near={near}
            visitPlanned={visitPlanned}
          />
        )}
      </div>
    </Sheet>
  );
}
