const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "under a minute", "12 minutes", "5 hours", "3 days". */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, "hour") : plural(Math.round(hours / 24), "day");
}

export const ago = (at: number, now: number) => (now - at < 60_000 ? "just now" : `${duration(now - at)} ago`);

export const dollars = (amount: number) => amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: amount % 1 ? 2 : 0 });

export const when = (at: number) => new Date(at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
