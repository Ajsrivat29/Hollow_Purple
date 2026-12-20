"use client";

import Link from "next/link";

import { More } from "@/components/dashboard/parts";
import { Stars } from "@/components/ui";
import type { CitedText, CompareSection, CustomersSection, HeatmapSection, InsightsView, ReviewsSection, WebSection } from "@/lib/analytics/types";
import { tabHref } from "@/lib/dashboard/tabs";
import { BarList, Heatmap, SplitBar, TimeChart } from "./charts";
import { AiTag, Connect, DataTable, Delta, formatMonthDay, formatValue, Numbers, Panel, smallButton, Stat, Summary } from "./parts";

export interface InsightsState {
  view: InsightsView | null;
  error: string | null;
}

/* ─────────────────────────────── headline ────────────────────────────── */

/** The one thing worth knowing today. */
export function Headline({ insights, onRetry }: { insights: InsightsState; onRetry: () => void }) {
  const headline = insights.view?.headline;
  return (
    // The muted grey is a shade too light on this tint.
    <div className="mt-2.5 rounded-2xl bg-accent-soft px-3 py-2.5 [&_summary]:text-fg" data-testid="headline">
      {headline ? (
        <>
          <AiTag ai={insights.view!.mode === "ai"} />
          <p className="mt-1 text-[16px] leading-snug font-semibold tracking-tight">{headline.text}</p>
          <Numbers facts={headline.facts} />
        </>
      ) : insights.view ? (
        <p className="text-[15px]">There isn’t enough information for a headline yet. Connect a source in Settings to get one.</p>
      ) : insights.error ? (
        <div className="text-[15px]">
          <p>{insights.error}</p>
          <button type="button" className={`${smallButton} mt-2`} onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : (
        <div aria-hidden="true" className="h-[68px]">
          <div className="h-4 w-24 animate-pulse rounded-full bg-surface" />
          <div className="mt-3 h-6 w-4/5 animate-pulse rounded-full bg-surface" />
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────── compare ─────────────────────────────── */

export function Compare({ compare }: { compare: CompareSection }) {
  return (
    <Panel title="This week vs last week" intro="The last 7 full days against the 7 before them. The dates above don’t change this.">
      <ul className="mt-2 grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
        {compare.rows.map((row) => {
          const show = (v: number | null) => (v === null ? "–" : formatValue(v, row.unit));
          return (
            <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 border-t border-line py-2.5">
              <div className="min-w-0">
                <h3 className="text-[14px] font-medium">{row.label}</h3>
                {row.thisWeek === null ? (
                  <p className="text-[13px] text-muted">Not connected</p>
                ) : (
                  <>
                    <Delta change={row.change} />
                    <p className="text-[13px] text-muted">
                      Week before: {show(row.lastWeek)}
                      {row.local !== null && <> · Similar businesses: {show(row.local)}</>}
                    </p>
                  </>
                )}
              </div>
              <p className="text-[26px] leading-tight font-semibold tracking-tight tabular-nums">
                <span className="sr-only">This week: </span>
                {show(row.thisWeek)}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 rounded-xl bg-surface-2 p-3 text-[13px] text-muted" data-testid="benchmark-note">
        {compare.benchmark.note}
      </p>
    </Panel>
  );
}

/* ────────────────────────────── foot traffic ─────────────────────────── */

export function Traffic({ data, summary, ai }: { data: HeatmapSection | null; summary: CitedText | undefined; ai: boolean }) {
  if (!data) {
    return (
      <Panel title="When you’re busy">
        <Connect title="No foot traffic yet">Upload a file from your door counter or check-in app, and this shows your busiest and quietest hours.</Connect>
      </Panel>
    );
  }
  return (
    <Panel title="When you’re busy" origin={data.origin} intro={`Average visits by day and hour, ${formatMonthDay(data.from)} – ${formatMonthDay(data.to)}. New Jersey time.`}>
      <Summary summary={summary} ai={ai} />
      {data.note && <p className="mt-2 text-[13px] text-muted">{data.note}</p>}
      {(data.busiest || data.quietest) && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(
            [
              ["▲ Busiest", data.busiest],
              ["▽ Quietest", data.quietest],
            ] as const
          ).map(
            ([name, w]) =>
              w && (
                <div key={name} className="rounded-2xl bg-surface-2 p-3">
                  <p className="text-[13px] text-muted">{name}</p>
                  <p className="text-[17px] font-semibold">{w.label}</p>
                  <p className="text-[13px] text-muted">About {Math.round(w.average)} visits</p>
                </div>
              ),
          )}
        </div>
      )}
      <Heatmap data={data} />
      <DataTable
        caption="Average visits by weekday and hour"
        head={["Day", ...data.hours.map((h) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "a" : "p"}`)]}
        rows={data.rows.map((r) => [r.weekday, ...(r.closed ? data.hours.map(() => "–") : r.values)])}
      />
    </Panel>
  );
}

/* ──────────────────────────────── reviews ────────────────────────────── */

function ReviewList({ reviews }: { reviews: ReviewsSection["recent"] }) {
  return (
    <ul className="mt-1 divide-y divide-line">
      {reviews.map((r, i) => (
        <li key={i} className="py-2.5">
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <Stars rating={r.rating} />
            <span>
              {r.rating} of 5 · {formatMonthDay(r.date)}
            </span>
          </p>
          {/* Review text is someone else's words: React shows it as text, never as markup. */}
          <p className="mt-0.5 text-[14px] break-words">{r.text || <span className="text-muted">No words, just stars.</span>}</p>
        </li>
      ))}
    </ul>
  );
}

const SHOWN_REVIEWS = 2;

export function Reviews({ data, summary, ai }: { data: ReviewsSection | null; summary: CitedText | undefined; ai: boolean }) {
  if (!data) {
    return (
      <Panel title="Ratings and reviews">
        <Connect title="No reviews yet">Upload a file of your reviews to see your rating over time and what people keep saying.</Connect>
      </Panel>
    );
  }
  const { sentiment } = data;
  const older = data.recent.slice(SHOWN_REVIEWS);
  return (
    <Panel title="Ratings and reviews" origin={data.origin}>
      <Summary summary={summary} ai={ai} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="Average rating" value={data.average?.toFixed(1) ?? "–"}>
          <p className="text-[13px] text-muted">from {data.count} reviews</p>
        </Stat>
        <Stat label="New reviews" value={data.newInRange}>
          <p className="text-[13px] text-muted">{data.newAverage === null ? "in these dates" : `averaging ${data.newAverage.toFixed(1)}`}</p>
        </Stat>
      </div>

      <h3 className="mt-4 text-[14px] font-semibold">Latest reviews</h3>
      {data.recent.length ? <ReviewList reviews={data.recent.slice(0, SHOWN_REVIEWS)} /> : <p className="mt-1 text-[13px] text-muted">No reviews in these dates.</p>}

      <More about="trend and older reviews">
        {older.length > 0 && <ReviewList reviews={older} />}
        <h3 className="mt-3 text-[14px] font-semibold">Average rating by week</h3>
        <TimeChart
          kind="line"
          domain={[1, 5]}
          label="Average rating by week"
          points={data.trend.map((w) => ({ label: w.label, value: w.average, detail: w.average === null ? "No reviews" : `${w.average.toFixed(1)} from ${w.count}` }))}
        />
        <DataTable caption="Average rating by week" head={["Week of", "Rating", "Reviews"]} rows={data.trend.map((w) => [w.label, w.average?.toFixed(1) ?? "–", w.count])} />

        <h3 className="mt-4 text-[14px] font-semibold">How people felt</h3>
        <p className="text-[13px] text-muted">{sentiment.basis}, judged by star rating</p>
        <SplitBar
          label="Review sentiment"
          parts={[
            { name: "Happy (4–5★)", value: sentiment.positive, color: "var(--viz-1)" },
            { name: "Mixed (3★)", value: sentiment.neutral, color: "var(--viz-muted)" },
            { name: "Unhappy (1–2★)", value: sentiment.negative, color: "var(--viz-2)" },
          ]}
        />
      </More>
    </Panel>
  );
}

/* ──────────────────────────────── website ────────────────────────────── */

export function Website({ data, summary, ai }: { data: WebSection | null; summary: CitedText | undefined; ai: boolean }) {
  if (!data) {
    return (
      <Panel title="Website and listing">
        <div className="mt-3 rounded-2xl border border-dashed border-line-strong p-4 text-[14px]">
          <p className="font-semibold">No online visits recorded yet</p>
          <p className="mt-1 text-muted">Views of your listing and website are counted automatically. Publishing a website and sharing its link is the quickest way to get some.</p>
          <Link href={tabHref("website")} className={`${smallButton} mt-3`}>
            Set up your website
          </Link>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="Website and listing" origin={data.origin}>
      <Summary summary={summary} ai={ai} />
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat label="Page views" value={data.views.toLocaleString("en-US")}>
          <Delta change={data.viewsChange} />
        </Stat>
        <Stat label="Visitors" value={data.visitors.toLocaleString("en-US")}>
          <p className="text-[13px] text-muted">once a day each</p>
        </Stat>
        <Stat label="Took action" value={data.conversion === null ? "–" : `${Math.round(data.conversion * 100)}%`}>
          <p className="text-[13px] text-muted">of visitors</p>
        </Stat>
      </div>

      <h3 className="mt-4 text-[14px] font-semibold">Page views over time</h3>
      <TimeChart kind="columns" label="Page views over time" points={data.series.map((p) => ({ label: p.label, value: p.views, detail: `${p.views} views, ${p.visitors} visitors` }))} />

      <h3 className="mt-4 text-[14px] font-semibold">Clicks to reach you</h3>
      <dl className="mt-1.5 grid grid-cols-3 gap-2">
        {(
          [
            ["Call", data.clicks.call],
            ["Directions", data.clicks.directions],
            ["Order or book", data.clicks.order],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse justify-end rounded-xl bg-surface-2 p-3">
            <dt className="text-[13px] text-muted">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <More about="sources, pages and the table">
        <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <h3 className="text-[14px] font-semibold">Where visitors came from</h3>
            {data.sources.length ? (
              <BarList items={data.sources.map((s) => ({ label: s.label, value: s.count, note: `${s.count} · ${Math.round(s.share * 100)}%` }))} />
            ) : (
              <p className="mt-1 text-[13px] text-muted">Not known yet.</p>
            )}
          </div>
          <div>
            <h3 className="text-[14px] font-semibold">Most viewed pages</h3>
            <BarList items={data.pages.map((p) => ({ label: p.label, value: p.views, note: `${p.views} views` }))} />
          </div>
        </div>
        <DataTable caption="Page views over time" head={["Period", "Views", "Visitors"]} rows={data.series.map((p) => [p.label, p.views, p.visitors])} />
      </More>
    </Panel>
  );
}

/* ─────────────────────────────── customers ───────────────────────────── */

export function Customers({ data, summary, ai }: { data: CustomersSection | null; summary: CitedText | undefined; ai: boolean }) {
  if (!data) {
    return (
      <Panel title="Customers">
        <Connect title="Can’t tell customers apart yet">
          Upload check-ins or register sales with a <code>customer_id</code> column to see who comes back. The ids are scrambled before they’re saved.
        </Connect>
      </Panel>
    );
  }
  return (
    <Panel title="Customers" origin={data.origin}>
      <Summary summary={summary} ai={ai} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="Customers" value={data.total.toLocaleString("en-US")}>
          <p className="text-[13px] text-muted">in these dates</p>
        </Stat>
        <Stat label="Come back" value={data.repeatRate === null ? "–" : `${Math.round(data.repeatRate * 100)}%`}>
          <p className="text-[13px] text-muted">have visited more than once</p>
        </Stat>
      </div>
      <h3 className="mt-4 text-[14px] font-semibold">New and returning</h3>
      <SplitBar
        label="New and returning customers"
        parts={[
          { name: "New", value: data.newCount, color: "var(--viz-1)" },
          { name: "Returning", value: data.returningCount, color: "var(--viz-2)" },
        ]}
      />
      {data.topDays.length > 0 && (
        <More about="your top days">
          <h3 className="mt-1 text-[14px] font-semibold">Your top days</h3>
          <p className="text-[13px] text-muted">{data.topDaysNote}</p>
          <BarList items={data.topDays.map((d) => ({ label: d.weekday, value: d.averageVisits, note: `about ${Math.round(d.averageVisits)}` }))} />
        </More>
      )}
    </Panel>
  );
}
