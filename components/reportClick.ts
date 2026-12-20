import type { ClickAction } from "@/lib/analytics/types";

/** Tells a claimed business's owner their button was used. Nothing about the visitor is sent. */
export function reportClick(businessId: string, action: ClickAction) {
  try {
    navigator.sendBeacon("/api/track", new Blob([JSON.stringify({ businessId, action })], { type: "application/json" }));
  } catch {
    /* counting is never worth an error */
  }
}
