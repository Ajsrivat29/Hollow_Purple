"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { Spinner } from "@/components/ui";
import { yelpSearchUrl, type YelpReviewsResponse } from "@/lib/yelp-reviews";
import type { PlaceSummary } from "@/lib/types";

const REFRESH_MS = 5 * 60_000;
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const linkClass = "inline-flex items-center gap-1.5 font-semibold text-accent underline underline-offset-4 hover:text-accent-hover";

export function YelpReviews({ place }: { place: Pick<PlaceSummary, "id" | "name" | "locality"> }) {
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<YelpReviewsResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { id } = place;

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    let pending = false;
    let disabled = false;

    async function load() {
      if (pending || disabled || document.hidden) return;
      pending = true;
      try {
        const response = await fetch(`/api/place/${encodeURIComponent(id)}/reviews`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Yelp reviews unavailable");
        const result = await response.json() as YelpReviewsResponse;
        if (!controller.signal.aborted) {
          disabled = result.status === "disabled";
          setData(result);
        }
      } catch {
        if (!controller.signal.aborted) setData({ status: "unavailable" });
      } finally {
        pending = false;
      }
    }

    void load();
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [expanded, id, attempt]);

  const matched = data?.status === "matched" ? data : null;
  const yelpUrl = matched?.businessUrl ?? yelpSearchUrl(place.name, place.locality);

  return (
    <details className="group rounded-2xl border border-line bg-surface-2" onToggle={(event) => {
      const open = event.currentTarget.open;
      if (!open) setData(null);
      setExpanded(open);
    }}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        {/* eslint-disable-next-line @next/next/no-img-element -- Yelp's official attribution image */}
        <img
          src="https://s3-media0.fl.yelpcdn.com/assets/srv0/yelp_styleguide/a4b4b8fcdebe/assets/img/logos/logo_desktop_xsmall_outline.png"
          alt=""
          loading="lazy"
          className="h-5 w-11 shrink-0 object-contain"
        />
        Yelp reviews
        <ChevronDown className="ml-auto size-4 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>

      {expanded && <div className="space-y-3 border-t border-line px-4 py-4 text-sm">
        <a href={yelpUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {matched ? "See all reviews on Yelp" : "Find this business on Yelp"}
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
        {!data && <p className="flex items-center gap-2 text-muted" role="status"><Spinner /> Loading Yelp reviews…</p>}
        {data?.status === "unavailable" && <p className="text-muted" role="status">
          Yelp reviews are temporarily unavailable.{" "}
          <button type="button" className={linkClass} onClick={() => {
            setData(null);
            setAttempt((value) => value + 1);
          }}>Try again</button>
        </p>}
        {data?.status === "unmatched" && <p className="text-muted">No verified Yelp match for this listing.</p>}
        {matched && matched.reviews.length === 0 && <p className="text-muted">No review excerpts are available for this listing.</p>}
        {matched && matched.reviews.length > 0 && (
          <ul className="space-y-2" aria-label="Review excerpts from Yelp">
            {matched.reviews.map(({ id, author, date, text, url }) => (
              <li key={id} className="rounded-xl border border-line bg-surface p-3 break-words">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="font-semibold">{author}</p>
                  {date && Number.isFinite(Date.parse(date)) && <time dateTime={date} className="text-xs text-muted">{dateFormat.format(new Date(date))}</time>}
                </div>
                <blockquote className="mt-2 leading-relaxed">{text}</blockquote>
                <a href={url} target="_blank" rel="noopener noreferrer" className={`${linkClass} mt-2 text-xs`} aria-label={`Read ${author}’s review on Yelp`}>
                  Read on Yelp <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>}
    </details>
  );
}
