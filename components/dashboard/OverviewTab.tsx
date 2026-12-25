"use client";

import { ArrowRight, CircleAlert, CircleCheck, Lightbulb } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";

import { TimeChart } from "@/components/analytics/charts";
import { DataTable, Delta, formatMonthDay, formatValue, OriginBadge } from "@/components/analytics/parts";
import { Headline, type InsightsState } from "@/components/analytics/sections";
import { Tour } from "@/components/analytics/Tour";
import { cn, Stars } from "@/components/ui";
import type { AccountBusiness } from "@/lib/account/api";
import type { CompareRow, Dashboard, Metric } from "@/lib/analytics/types";
import { DATA_PATH, INBOX_PATH, tabHref } from "@/lib/dashboard/tabs";
import type { RadarBoard } from "@/lib/radar/types";
import { ThemesCard } from "@/components/themes/ThemesCard";
import { Box, DemoNote, LoadError, TabSkeleton } from "./parts";
import { useDashboard, useInsights, useRadar, useStore } from "./store";

const inlineLink = "font-semibold text-accent underline underline-offset-2";

function Kpi({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-[92px] min-w-0 flex-col rounded-2xl border border-line bg-surface px-3 py-2.5 shadow-soft">
      <p className="text-[12px] leading-snug text-muted sm:text-[13px]">{label}</p>
      <p className="mt-1 text-[26px] leading-none font-semibold tracking-tight break-words">{value}</p>
      <div className="mt-auto pt-1.5 text-[12px] leading-snug text-muted [&>span]:text-[12px]">{children}</div>
    </li>
  );
}

const connect = (what: string) => (
  <Link href={DATA_PATH} className={inlineLink} aria-label={`Connect a source for ${what}`}>
    Connect a source
  </Link>
);

/** The numbers worth a first look, each with how it moved against the week before. */
function Kpis({ board }: { board: Dashboard }) {
  const row = (id: CompareRow["id"]) => board.compare.rows.find((r) => r.id === id);
  const weekly = (id: CompareRow["id"], label: string, what: string) => {
    const found = row(id);
    const value = found?.thisWeek;
    return (
      <Kpi label={label} value={found && value !== null && value !== undefined ? formatValue(value, found.unit) : "–"}>
        {!found || value === null || value === undefined ? (
          connect(what)
        ) : found.change.direction === "flat" ? (
          // Said shorter than elsewhere, so it fits one line of a card.
          <Delta change={{ ...found.change, text: "level" }} since="with last week" />
        ) : (
          <Delta change={found.change} since="vs last week" />
        )}
      </Kpi>
    );
  };
  const { customers } = board;
  const { rating } = board.today;
  return (
    <ul aria-label="Key numbers" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {weekly("visits", "Visits this week", "visits")}
      {weekly("clicks", "Calls & clicks this week", "calls and clicks")}
      <Kpi label="New customers, 30 days" value={customers ? customers.newCount.toLocaleString("en-US") : "–"}>
        {customers ? `of ${customers.total.toLocaleString("en-US")} customers` : connect("customers")}
      </Kpi>
      {weekly("revenue", "Revenue this week", "revenue")}
      <Kpi label="Your rating" value={rating ? rating.value.toFixed(1) : "–"}>
        {rating ? (
          <span className="flex flex-wrap items-center gap-x-1.5">
            <Stars rating={rating.value} size={12} />
            {rating.count} reviews
          </span>
        ) : (
          connect("reviews")
        )}
      </Kpi>
      {weekly("websiteVisitors", "Online visitors this week", "online visitors")}
    </ul>
  );
}

interface Alert {
  id: string;
  text: string;
  href: string;
}

/** Things waiting on the owner, most pressing first. */
function alertsFor(business: AccountBusiness, board: Dashboard, radar: RadarBoard | null): Alert[] {
  const alerts: Alert[] = [];
  const waiting = radar?.counter.waiting ?? 0;
  if (waiting) alerts.push({ id: "radar", text: `${waiting} customer ${waiting === 1 ? "message is" : "messages are"} waiting for a reply`, href: INBOX_PATH });
  if (business.status === "taken_down") alerts.push({ id: "down", text: "Your website is offline", href: tabHref("website") });
  if (business.awaitingReview) alerts.push({ id: "review", text: "Your claim is waiting for review", href: tabHref("settings") });
  if (business.websiteStatus === "none") alerts.push({ id: "site", text: "No website yet", href: tabHref("website") });
  for (const source of board.sources) {
    if (source.canUpload && source.origin === "none") alerts.push({ id: source.id, text: `${source.label} isn’t connected`, href: DATA_PATH });
  }
  return alerts;
}

function TodayMetric({ label, metric, money }: { label: string; metric: Metric | null; money?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2 px-2.5 py-1.5">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="text-[19px] leading-tight font-semibold tracking-tight">{metric ? formatValue(metric.value, money ? "money" : "count") : "–"}</p>
      <p className="text-[12px] leading-snug">{metric ? <Delta change={metric.change} /> : connect(label.toLowerCase())}</p>
    </div>
  );
}

const rowLink =
  "group flex min-h-7 items-center gap-2 rounded-lg px-1.5 py-0.5 text-[14px] hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";
const subheading = "mt-2 text-[13px] font-semibold";

function Today({ board, business, radar, insights, onRetry }: { board: Dashboard; business: AccountBusiness; radar: RadarBoard | null; insights: InsightsState; onRetry: () => void }) {
  const { today } = board;
  const alerts = alertsFor(business, board, radar);
  const ideas = insights.view?.insights.filter((i) => !i.done).slice(0, 3);
  const alertsHeading = useId();
  const ideasHeading = useId();
  return (
    <Box title="Today at a glance" aside={<p className="text-[13px] text-muted">{`${today.weekday}, ${formatMonthDay(today.day)}`}</p>}>
      <Headline insights={insights} onRetry={onRetry} />
      <div className="mt-2 grid grid-cols-3 gap-2">
        <TodayMetric label="Visits today" metric={today.visits} />
        <TodayMetric label="Revenue today" metric={today.revenue} money />
        <TodayMetric label="Online views today" metric={today.websiteViews} />
      </div>
      <p className="mt-1 text-[12px] text-muted">Compared with last {today.weekday} by this time.</p>

      <div className="flex items-end justify-between gap-2">
        <h3 id={alertsHeading} className={subheading}>
          Needs you
        </h3>
        {alerts.length > 2 && (
          <Link href={tabHref("settings")} className={cn(inlineLink, "text-[12px]")}>
            {alerts.length - 2} more in Settings
          </Link>
        )}
      </div>
      {alerts.length ? (
        <ul aria-labelledby={alertsHeading}>
          {alerts.slice(0, 2).map((alert) => (
            <li key={alert.id}>
              <Link href={alert.href} className={rowLink}>
                <CircleAlert className="size-4 shrink-0 text-accent" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{alert.text}</span>
                <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex min-h-7 items-center gap-2 px-1.5 text-[14px] text-muted">
          <CircleCheck className="size-4 shrink-0 text-accent" aria-hidden="true" />
          Nothing is waiting on you.
        </p>
      )}

      <h3 id={ideasHeading} className={subheading}>
        To do this week
      </h3>
      {ideas ? (
        ideas.length ? (
          <ul aria-labelledby={ideasHeading}>
            {ideas.map((idea) => (
              <li key={idea.id}>
                <Link href={tabHref("ai-tools")} className={rowLink}>
                  <Lightbulb className="size-4 shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{idea.title}</span>
                  <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-1.5 text-[14px] text-muted">
            All done. More ideas are on <Link href={tabHref("ai-tools")} className={inlineLink}>AI Tools</Link>.
          </p>
        )
      ) : insights.error ? (
        <p className="px-1.5 text-[14px] text-muted">Ideas didn’t load. Use “Try again” above.</p>
      ) : (
        <div aria-hidden="true" className="flex flex-col gap-2 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-6 animate-pulse rounded-lg bg-surface-2" />
          ))}
        </div>
      )}
    </Box>
  );
}

const fittingHeight = () => (window.innerWidth < 640 ? 190 : Math.round(Math.min(300, Math.max(150, window.innerHeight - 610))));

/** As tall as the screen leaves room for, so the whole tab shows at once on a laptop. Only used once the numbers are in the browser. */
function useChartHeight() {
  const [height, setHeight] = useState(fittingHeight);
  useEffect(() => {
    const resized = () => setHeight(fittingHeight());
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  return height;
}

function MainChart({ board }: { board: Dashboard }) {
  const height = useChartHeight();
  const { web } = board;
  return (
    <Box title="Online views, last 30 days" aside={web ? <OriginBadge origin={web.origin} /> : undefined} className="flex flex-1 flex-col">
      {web && web.views > 0 ? (
        <>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
            <span>
              {web.views.toLocaleString("en-US")} views from {web.visitors.toLocaleString("en-US")} visitors
            </span>
            <Delta change={web.viewsChange} since="on the 30 days before" />
          </p>
          <TimeChart kind="columns" height={height} label="Online views over the last 30 days" points={web.series.map((p) => ({ label: p.label, value: p.views, detail: `${p.views} views, ${p.visitors} visitors` }))} />
          <div className="mt-auto flex flex-wrap items-end justify-between gap-2">
            <DataTable caption="Online views over the last 30 days" head={["Period", "Views", "Visitors"]} rows={web.series.map((p) => [p.label, p.views, p.visitors])} />
            <Link href={tabHref("analytics")} className="inline-flex items-center gap-1 rounded-md text-[13px] font-semibold text-accent">
              More in Analytics
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </>
      ) : (
        <div className="mt-3 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-[14px]">
          <p className="font-semibold">No online visits in the last 30 days</p>
          <p className="mt-1 max-w-sm text-muted">Views of your listing and website are counted automatically. Sharing your website’s link is the quickest way to get some.</p>
          <p className="mt-2">
            <Link href={tabHref("website")} className={inlineLink}>
              Go to your Website page
            </Link>
          </p>
        </div>
      )}
    </Box>
  );
}

/** The numbers at the top of the home page. */
export function OverviewTab() {
  const { business } = useStore();
  const numbers = useDashboard({ range: "30d" });
  const { insights, retry } = useInsights();
  const radar = useRadar();
  const board = numbers.data;

  if (!board && numbers.error) return <LoadError title="Your numbers didn’t load" message={numbers.error} onRetry={numbers.retry} />;
  // Messages too, so a row for them doesn't push the others down a moment later.
  if (!board || (!radar.data && !radar.error)) return <TabSkeleton tab="overview" label="Loading your numbers…" />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-5 items-start justify-between gap-2 max-sm:contents">
        <DemoNote demo={board.demo} />
        <div className="ml-auto shrink-0 leading-5 max-sm:order-last max-sm:mx-auto">
          <Tour />
        </div>
      </div>
      <Kpis board={board} />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Today board={board} business={business} radar={radar.data?.board ?? null} insights={insights} onRetry={retry} />
        <div className="flex min-w-0 flex-col gap-3">
          <MainChart board={board} />
          <ThemesCard />
        </div>
      </div>
    </div>
  );
}
