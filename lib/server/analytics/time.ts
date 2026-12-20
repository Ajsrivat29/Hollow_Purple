/**
 * Every day, hour and weekday on the dashboard is New Jersey time.
 * Days are "YYYY-MM-DD"; weekdays run 0 = Monday … 6 = Sunday.
 */
const NJ = "America/New_York";
const HOUR = 3_600_000;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: NJ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});
/** Offset from UTC per UTC hour. Asking Intl once per row would be far too slow. */
const offsets = new Map<number, number>();

function offsetAt(ms: number): number {
  const hour = Math.floor(ms / HOUR);
  let offset = offsets.get(hour);
  if (offset === undefined) {
    const p = Object.fromEntries(clock.formatToParts(new Date(hour * HOUR)).map((part) => [part.type, part.value]));
    offset = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour)) - hour * HOUR;
    if (offsets.size > 50_000) offsets.clear();
    offsets.set(hour, offset);
  }
  return offset;
}

export function localTime(ms: number): { day: string; hour: number; weekday: number } {
  const shifted = new Date(ms + offsetAt(ms));
  return { day: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours(), weekday: (shifted.getUTCDay() + 6) % 7 };
}

export const todayIn = (now: number) => localTime(now).day;

const utcNoon = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
};

export const isRealDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(utcNoon(day)).toISOString().slice(0, 10) === day;
export const addDays = (day: string, n: number) => new Date(utcNoon(day) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: string) => (new Date(utcNoon(day)).getUTCDay() + 6) % 7;
/** Number of days from `from` to `to`, counting both. */
export const daysInclusive = (from: string, to: string) => Math.round((utcNoon(to) - utcNoon(from)) / 86_400_000) + 1;

export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) out.push(day);
  return out;
}

/** The instant of a New Jersey wall-clock time. */
export function instantOf(day: string, hour: number, minute = 0): number {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  // 5 hours behind UTC in winter, 4 in summer.
  const winter = wall + 5 * HOUR;
  return offsetAt(winter) === -5 * HOUR ? winter : wall + 4 * HOUR;
}

export function shortDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export function hourName(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour % 24 < 12 ? "AM" : "PM"}`;
}

/** "9–11 AM", "11 AM–1 PM". */
export function hourSpan(start: number, end: number): string {
  const a = hourName(start);
  const b = hourName(end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}
