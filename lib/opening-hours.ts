import type { OpenState } from "@/lib/types";
import type { VisitTime } from "@/lib/visit-time";

/**
 * Reads the common forms of OpenStreetMap's `opening_hours` tag, e.g.
 *   "Mo-Fr 09:00-17:00; Sa 10:00-14:00; Su off", "24/7", "Mo-Su 17:00-02:00".
 * Anything fancier (months, sunrise, "by appointment"…) returns null, so we say
 * "hours unavailable" instead of guessing.
 * Spec: https://wiki.openstreetmap.org/wiki/Key:opening_hours
 */

/** [start, end] in minutes from midnight. `end` above 1440 runs past midnight. */
export type Interval = [number, number];
/** Seven days, index 0 = Monday. An empty list means closed. */
export type Schedule = Interval[][];

const DAY = 1440;
const WEEK = 7 * DAY;
const CODES = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const DAY_TOKEN = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)";
const DAY_SELECTOR = new RegExp(`^(${DAY_TOKEN}(?:\\s*[-,]\\s*${DAY_TOKEN})*)\\s*:?\\s*`);
const TIME_RANGE = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;

/** Days named by a selector like "Mo-We,Fr". Holidays are ignored. null = unreadable. */
function parseDays(selector: string): number[] | null {
  const days: number[] = [];
  for (const part of selector.split(",")) {
    const [from, to] = part.split("-").map((s) => s.trim());
    if (from === "PH" || from === "SH") continue;
    const a = CODES.indexOf(from);
    const b = to === undefined ? a : CODES.indexOf(to);
    if (a < 0 || b < 0) return null;
    for (let d = a; ; d = (d + 1) % 7) {
      days.push(d);
      if (d === b) break;
    }
  }
  return days;
}

function parseTimes(text: string): Interval[] | null {
  const intervals: Interval[] = [];
  for (const part of text.split(",")) {
    const m = TIME_RANGE.exec(part.trim());
    if (!m) return null;
    const [h1, m1, h2, m2] = m.slice(1).map(Number);
    if (h1 > 24 || h2 > 48 || m1 > 59 || m2 > 59) return null;
    const start = h1 * 60 + m1;
    let end = h2 * 60 + m2;
    if (end <= start) end += DAY;
    intervals.push([start, end]);
  }
  return intervals;
}

export function parseOpeningHours(raw: string | null | undefined): Schedule | null {
  const text = raw?.trim().replace(/[–—]/g, "-");
  if (!text || text.length > 300) return null;
  if (text === "24/7") return CODES.map(() => [[0, DAY]]);

  // A comma before a new day name starts an "additional" rule: "Mo-Fr 9:00-17:00, Sa 10:00-14:00".
  const rules = text
    .replace(new RegExp(`(\\d|off|closed)\\s*,\\s*(?=${DAY_TOKEN})`, "g"), "$1;+")
    .split(";")
    .map((r) => r.trim())
    .filter(Boolean);

  const week: (Interval[] | undefined)[] = Array(7).fill(undefined);
  for (let rule of rules) {
    const additional = rule.startsWith("+");
    if (additional) rule = rule.slice(1).trim();

    let days = [0, 1, 2, 3, 4, 5, 6];
    const selector = DAY_SELECTOR.exec(rule);
    if (selector) {
      const parsed = parseDays(selector[1]);
      if (!parsed) return null;
      if (!parsed.length) continue; // holiday-only rule
      days = parsed;
      rule = rule.slice(selector[0].length).trim();
    }

    let intervals: Interval[] | null;
    if (rule === "off" || rule === "closed") intervals = [];
    else if (rule === "24/7") intervals = [[0, DAY]];
    else intervals = parseTimes(rule);
    if (!intervals) return null;

    for (const d of days) {
      week[d] = additional ? [...(week[d] ?? []), ...intervals] : intervals;
    }
  }

  if (week.every((d) => d === undefined)) return null;
  return week.map((d) => [...(d ?? [])].sort((a, b) => a[0] - b[0]));
}

/** Current weekday (0 = Monday) and minutes past midnight in New Jersey. */
export function newJerseyClock(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { day, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** Open periods as minutes from Monday 00:00, with touching periods joined. */
function weekPeriods(schedule: Schedule): Interval[] {
  const periods = schedule
    .flatMap((day, d) => day.map(([s, e]): Interval => [d * DAY + s, d * DAY + e]))
    .sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [s, e] of periods) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/** Regular weekly hours at a local wall-clock time, including overnight periods. */
export function openDuringVisit(schedule: Schedule | null, visit: VisitTime): boolean {
  if (!schedule) return false;
  const at = visit.day * DAY + visit.minutes;
  return weekPeriods(schedule).some(([from, to]) => (at >= from && at < to) || (at + WEEK >= from && at + WEEK < to));
}

export function openStateAt(schedule: Schedule | null, now: Date): OpenState {
  if (!schedule) return { openNow: null, nextChange: null };
  const { day, minutes } = newJerseyClock(now);
  const at = day * DAY + minutes;
  const periods = weekPeriods(schedule);
  // Look at last week, this week and next week so periods that wrap Sunday night work.
  const timeline: Interval[] = [];
  for (const shift of [-WEEK, 0, WEEK]) {
    for (const [s, e] of periods) {
      const next: Interval = [s + shift, e + shift];
      const last = timeline[timeline.length - 1];
      if (last && next[0] <= last[1]) last[1] = Math.max(last[1], next[1]);
      else timeline.push(next);
    }
  }
  const current = timeline.find(([s, e]) => at >= s && at < e);
  const change = current ? current[1] : timeline.find(([s]) => s > at)?.[0];
  // No change within a week means always open (or always closed).
  const until = change === undefined || change - at >= WEEK ? null : change - at;
  const wholeMinute = now.getTime() - (now.getTime() % 60_000);
  return {
    openNow: !!current,
    nextChange: until === null ? null : new Date(wholeMinute + until * 60_000).toISOString(),
  };
}

function clockLabel(total: number): string {
  const minutes = total % DAY;
  const hour = Math.floor(minutes / 60);
  const suffix = hour >= 12 ? "PM" : "AM";
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minutes % 60).padStart(2, "0")} ${suffix}`;
}

/** "Monday: 9:00 AM – 5:00 PM", one line per day starting Monday. */
export function weekdayLines(schedule: Schedule): string[] {
  return schedule.map((day, d) => {
    if (!day.length) return `${DAY_NAMES[d]}: Closed`;
    if (day.some(([s, e]) => s === 0 && e >= DAY)) return `${DAY_NAMES[d]}: Open 24 hours`;
    return `${DAY_NAMES[d]}: ${day.map(([s, e]) => `${clockLabel(s)} – ${clockLabel(e)}`).join(", ")}`;
  });
}
