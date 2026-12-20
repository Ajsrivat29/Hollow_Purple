export const VISIT_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export interface VisitTime {
  day: number;
  minutes: number;
}

export function parseVisitTime(value: string | null | undefined): VisitTime | null {
  const fields = /^([0-6])-([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? "");
  if (!fields) return null;
  const [, day, hour, minute] = fields;
  return { day: Number(day), minutes: Number(hour) * 60 + Number(minute) };
}

export function visitTimeLabel(value: string | undefined): string | null {
  const visit = parseVisitTime(value);
  if (!visit) return null;
  const hour = Math.floor(visit.minutes / 60);
  const minutes = visit.minutes % 60;
  return `${VISIT_DAYS[visit.day]} at ${hour % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}
