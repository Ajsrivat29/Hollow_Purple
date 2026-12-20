import { call, post } from "@/components/builder/api";
import type { DashboardResponse, InsightsResponse, RangeQuery, UploadSource } from "@/lib/analytics/types";

export function rangeParams(query: RangeQuery): string {
  const params = new URLSearchParams({ range: query.range });
  if (query.range === "custom") {
    params.set("from", query.from ?? "");
    params.set("to", query.to ?? "");
  }
  return params.toString();
}

const remove = <T,>(path: string, data: unknown) => call<T>(path, { method: "DELETE", body: JSON.stringify(data) });

export const analyticsApi = {
  dashboard: (query: RangeQuery, signal?: AbortSignal) => call<DashboardResponse>(`/api/analytics/dashboard?${rangeParams(query)}`, signal ? { signal } : {}),
  insights: (signal?: AbortSignal) => call<InsightsResponse>("/api/analytics/insights", signal ? { signal } : {}),
  act: (insightId: string) => post<InsightsResponse>("/api/analytics/actions", { insightId }),
  undo: (insightId: string) => remove<InsightsResponse>("/api/analytics/actions", { insightId }),
  importCsv: (source: UploadSource, csv: string) => post<{ imported: number; skipped: number }>("/api/analytics/import", { source, csv }),
  removeImport: (source: UploadSource) => remove<{ ok: true }>("/api/analytics/import", { source }),
  redeem: (promotionId: string, count: number, amount?: number) =>
    post<{ ok: true }>("/api/analytics/redemptions", { promotionId, count, ...(amount === undefined ? {} : { amount }) }),
  switchBusiness: (position: number) => post<{ ok: true }>("/api/analytics/business", { position }),
};
