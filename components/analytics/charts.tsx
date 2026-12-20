"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { cn } from "@/components/ui";
import type { HeatmapSection, TrafficWindow } from "@/lib/analytics/types";

const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hourShort = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h % 24 < 12 ? "a" : "p"}`;
const hourLong = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`;

function Tooltip({ x, y, value, label }: { x: number; y: number; value: string; label: string }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-xl border border-line bg-surface px-2.5 py-1.5 text-center whitespace-nowrap shadow-float"
      style={{ left: `clamp(64px, ${x}px, calc(100% - 64px))`, top: y - 6 }}
    >
      <p className="text-[14px] font-semibold">{value}</p>
      <p className="text-[12px] text-muted">{label}</p>
    </div>
  );
}

/* ─────────────────────────────── heatmap ─────────────────────────────── */

const inWindow = (w: TrafficWindow | null, weekday: number, hour: number) => Boolean(w && w.weekday === weekday && hour >= w.startHour && hour < w.endHour);

/**
 * Visits by weekday and hour: one colour, darker for more. The busiest window is
 * ringed solid and the quietest dashed, each with a mark, so they don't rely on
 * colour. One cell is tabbable; arrow keys move between cells.
 */
export function Heatmap({ data }: { data: HeatmapSection }) {
  const [active, setActive] = useState<[number, number] | null>(null);
  const [focus, setFocus] = useState<[number, number]>([0, 0]);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const cells = useRef(new Map<string, HTMLTableCellElement>());

  function show(weekday: number, column: number) {
    const cell = cells.current.get(`${weekday}:${column}`);
    if (!cell || !box.current) return;
    const c = cell.getBoundingClientRect();
    const b = box.current.getBoundingClientRect();
    setActive([weekday, column]);
    setTip({ x: c.left - b.left + c.width / 2, y: c.top - b.top });
  }
  const hide = () => setActive(null);

  function move(e: KeyboardEvent, weekday: number, column: number) {
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const delta = step[e.key];
    if (!delta) return;
    e.preventDefault();
    const next: [number, number] = [Math.min(6, Math.max(0, weekday + delta[0])), Math.min(data.hours.length - 1, Math.max(0, column + delta[1]))];
    setFocus(next);
    cells.current.get(`${next[0]}:${next[1]}`)?.focus();
  }

  const describe = (weekday: number, column: number) => {
    const hour = data.hours[column];
    const row = data.rows[weekday];
    const value = row.closed ? "Closed" : `${row.values[column]} visits`;
    const mark = inWindow(data.busiest, weekday, hour) ? " (busiest window)" : inWindow(data.quietest, weekday, hour) ? " (quietest window)" : "";
    return { value, label: `${row.weekday} ${hourLong(hour)}–${hourLong(hour + 1)}${mark}` };
  };
  const every = data.hours.length > 12 ? 3 : 2;

  return (
    <div ref={box} className="relative mt-4" onPointerLeave={hide}>
      <table className="w-full table-fixed border-separate border-spacing-[2px]" role="grid" aria-label="Average visits by weekday and hour. Use arrow keys to move.">
        <thead>
          <tr>
            <td className="w-9" />
            {data.hours.map((h, i) => (
              <th key={h} scope="col" className="overflow-visible p-0 text-left text-[11px] font-normal whitespace-nowrap text-muted">
                <span className={cn(i % every ? "sr-only" : "")}>{hourShort(h)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, weekday) => (
            <tr key={row.weekday}>
              <th scope="row" className="pr-1 text-left text-[12px] font-normal text-muted">
                <abbr title={row.weekday} className="no-underline">
                  {SHORT[weekday]}
                </abbr>
              </th>
              {data.hours.map((hour, column) => {
                const value = row.values[column];
                const share = data.max ? value / data.max : 0;
                const busy = inWindow(data.busiest, weekday, hour);
                const quiet = inWindow(data.quietest, weekday, hour);
                const text = describe(weekday, column);
                return (
                  <td
                    key={hour}
                    ref={(el) => {
                      if (el) cells.current.set(`${weekday}:${column}`, el);
                    }}
                    role="gridcell"
                    tabIndex={focus[0] === weekday && focus[1] === column ? 0 : -1}
                    aria-label={`${text.label}: ${text.value}`}
                    onPointerEnter={() => show(weekday, column)}
                    onPointerDown={() => show(weekday, column)}
                    onFocus={() => {
                      setFocus([weekday, column]);
                      show(weekday, column);
                    }}
                    onBlur={hide}
                    onKeyDown={(e) => move(e, weekday, column)}
                    className={cn(
                      "relative h-7 rounded-[4px] p-0 text-center align-middle text-[10px] leading-none font-bold",
                      busy && "outline-2 -outline-offset-1 outline-fg outline-solid",
                      quiet && "outline-2 -outline-offset-1 outline-fg outline-dashed",
                      active?.[0] === weekday && active[1] === column && "brightness-110",
                    )}
                    style={{
                      background: row.closed
                        ? "repeating-linear-gradient(45deg, transparent 0 3px, var(--line) 3px 4px)"
                        : `color-mix(in oklab, var(--viz-1) ${value ? Math.round(10 + share * 90) : 0}%, var(--surface-2))`,
                    }}
                  >
                    {(busy || quiet) && (
                      <span aria-hidden="true" className={share > 0.55 ? "text-accent-fg" : "text-fg"}>
                        {busy ? "▲" : "▽"}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {active && tip && <Tooltip x={tip.x} y={tip.y} {...describe(active[0], active[1])} />}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
        <span className="flex items-center gap-1.5">
          Fewer
          <span
            aria-hidden="true"
            className="h-2.5 w-20 rounded-full"
            style={{ background: "linear-gradient(to right, color-mix(in oklab, var(--viz-1) 10%, var(--surface-2)), var(--viz-1))" }}
          />
          More visits
        </span>
        <span>▲ solid outline: busiest</span>
        <span>▽ dashed outline: quietest</span>
        {data.rows.some((r) => r.closed) && <span>Striped: closed</span>}
      </div>
    </div>
  );
}

/* ─────────────────────────── columns and lines ───────────────────────── */

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface Point {
  label: string;
  /** Null: nothing that period (a gap in a line). */
  value: number | null;
  /** What the tooltip says, such as "42 views · 30 visitors". */
  detail: string;
}

const TOP = 8;
const LEFT = 34;

/** A single series over time: columns for counts, a line for a level such as a rating. */
export function TimeChart({ points, kind, label, domain, height: HEIGHT = 150 }: { points: Point[]; kind: "columns" | "line"; label: string; domain?: [number, number]; height?: number }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const known = points.map((p) => p.value).filter((v): v is number => v !== null);
  const [low, high] = domain ?? [0, niceCeiling(Math.max(1, ...known))];
  const plot = Math.max(0, width - LEFT);
  const band = points.length ? plot / points.length : 0;
  const x = (i: number) => LEFT + band * (i + 0.5);
  const y = (v: number) => TOP + (HEIGHT - TOP) * (1 - (v - low) / (high - low || 1));
  const ticks = [low, (low + high) / 2, high];
  const bar = Math.min(24, Math.max(2, band - 2));
  const path = points
    .map((p, i) => (p.value === null ? "" : `${i === 0 || points[i - 1].value === null ? "M" : "L"}${x(i)},${y(p.value)}`))
    .join(" ");
  const nearest = (e: PointerEvent) => {
    const left = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(Math.min(points.length - 1, Math.max(0, Math.floor((left - LEFT) / (band || 1)))));
  };
  function keys(e: KeyboardEvent) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((i) => Math.min(points.length - 1, Math.max(0, (i ?? (step > 0 ? -1 : points.length)) + step)));
  }
  const shown = active === null ? null : points[active];

  return (
    <div ref={ref} className="relative mt-3">
      <div
        tabIndex={0}
        role="group"
        aria-label={`${label}. Use left and right arrow keys to read each point.`}
        className="rounded-lg"
        onPointerMove={nearest}
        onPointerDown={nearest}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={keys}
      >
        <svg width={width} height={HEIGHT + 4} aria-hidden="true" className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={LEFT} x2={width} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
              <text x={LEFT - 6} y={y(t) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">
                {Number.isInteger(t) ? t.toLocaleString("en-US") : t.toFixed(1)}
              </text>
            </g>
          ))}
          {kind === "columns" ? (
            points.map((p, i) => {
              if (!p.value) return null;
              const top = y(p.value);
              const r = Math.min(4, bar / 2, HEIGHT - top);
              const left = x(i) - bar / 2;
              return (
                <path
                  key={i}
                  d={`M${left},${HEIGHT} V${top + r} Q${left},${top} ${left + r},${top} H${left + bar - r} Q${left + bar},${top} ${left + bar},${top + r} V${HEIGHT} Z`}
                  fill="var(--viz-1)"
                  opacity={active === null || active === i ? 1 : 0.55}
                />
              );
            })
          ) : (
            <>
              <path d={path} fill="none" stroke="var(--viz-1)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              {points.map((p, i) =>
                p.value === null ? null : (
                  <circle key={i} cx={x(i)} cy={y(p.value)} r={active === i ? 5 : 4} fill="var(--viz-1)" stroke="var(--surface)" strokeWidth={2} />
                ),
              )}
              {active !== null && <line x1={x(active)} x2={x(active)} y1={TOP} y2={HEIGHT} stroke="var(--line-strong)" strokeWidth={1} />}
            </>
          )}
        </svg>
      </div>
      {points.length > 0 && (
        <div className="flex justify-between text-[11px] text-muted" style={{ paddingLeft: LEFT }} aria-hidden="true">
          <span>{points[0].label}</span>
          {points.length > 2 && <span>{points[Math.floor((points.length - 1) / 2)].label}</span>}
          {points.length > 1 && <span>{points[points.length - 1].label}</span>}
        </div>
      )}
      {shown && active !== null && <Tooltip x={x(active)} y={shown.value === null ? HEIGHT / 2 : y(shown.value)} value={shown.detail} label={shown.label} />}
      <p className="sr-only" role="status">
        {shown ? `${shown.label}: ${shown.detail}` : ""}
      </p>
    </div>
  );
}

/** A round number at or above the largest value, whose half is also round. */
function niceCeiling(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 6, 8, 10].find((s) => s * power >= value)!;
  return Math.max(2, step * power);
}

/* ──────────────────────────────── bars ───────────────────────────────── */

/** Named amounts, largest first, each labelled with its value. */
export function BarList({ items }: { items: { label: string; value: number; note: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="mt-2 flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item.label}>
          <p className="flex justify-between gap-3 text-[14px]">
            <span className="min-w-0 break-words">{item.label}</span>
            <span className="shrink-0 text-muted tabular-nums">{item.note}</span>
          </p>
          <div className="mt-1 h-2 rounded-r-[4px]" style={{ width: `${Math.max(1, (item.value / max) * 100)}%`, background: "var(--viz-1)" }} aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

/** One whole split into parts, with a legend that carries the names and numbers. */
export function SplitBar({ parts, label }: { parts: { name: string; value: number; color: string }[]; label: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) return null;
  const share = (v: number) => `${Math.round((v / total) * 100)}%`;
  return (
    <div className="mt-3">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.value} (${share(p.value)})`).join(", ")}`}>
        {parts.map((p) => (p.value ? <div key={p.name} title={`${p.name}: ${p.value} (${share(p.value)})`} style={{ flexGrow: p.value, flexBasis: 0, background: p.color }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: p.color }} aria-hidden="true" />
            {p.name}
            <span className="font-semibold tabular-nums">{p.value.toLocaleString("en-US")}</span>
            <span className="text-muted">{share(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
