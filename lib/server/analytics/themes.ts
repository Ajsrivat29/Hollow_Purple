/**
 * What reviews keep mentioning, found with plain keyword rules, so every count
 * on the dashboard can be traced to actual reviews. A review rated 4 or 5 counts
 * its themes as praise; 3 or lower as complaints.
 */
const THEMES = [
  { id: "staff", praise: "friendly staff", complaint: "staff attitude", pattern: /\b(staff|team|friendly|helpful|kind|rude|pharmacist|listen)\b/i },
  { id: "wait", praise: "quick service", complaint: "long waits", pattern: /\b(wait|waits|waiting|waited|line|queue|slow|quick|fast|late)\b/i },
  { id: "quality", praise: "quality", complaint: "quality", pattern: /\b(quality|fresh|delicious|tasty|stale|bland|excellent)\b/i },
  { id: "price", praise: "good value", complaint: "high prices", pattern: /\b(price|prices|pricey|expensive|overpriced|cheap|value)\b/i },
  { id: "clean", praise: "cleanliness", complaint: "cleanliness", pattern: /\b(clean|spotless|dirty|messy|hygiene)\b/i },
  { id: "parking", praise: "easy parking", complaint: "parking", pattern: /\bparking\b/i },
  { id: "atmosphere", praise: "atmosphere", complaint: "noise or space", pattern: /\b(atmosphere|cozy|cosy|ambiance|loud|noisy|cramped)\b/i },
  { id: "selection", praise: "selection", complaint: "things selling out", pattern: /\b(selection|sold out|variety|choice|out of stock|not much left)\b/i },
] as const;

export function recurringThemes(reviews: { value: number; text?: string }[], kind: "praise" | "complaint", limit = 3): { theme: string; count: number }[] {
  const wanted = reviews.filter((r) => (kind === "praise" ? r.value >= 4 : r.value <= 3));
  return THEMES.map((t) => ({ theme: t[kind], count: wanted.filter((r) => r.text && t.pattern.test(r.text)).length }))
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme))
    .slice(0, limit);
}
