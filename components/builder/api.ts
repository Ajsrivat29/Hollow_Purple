import type {
  DraftResponse,
  OwnerSiteView,
  SiteStateResponse,
  VerifyRequestResponse,
} from "@/lib/sites/api";
import type { ApiErrorBody } from "@/lib/types";
import type { IntakeFacts, SiteCopy } from "@/lib/sites/schemas";

/** An error from the /api/sites routes, with what the UI needs to explain it. */
export class SiteApiError extends Error {
  status: number;
  code: string;
  fields: { path: string; message: string }[];
  retryAfter: number | null;
  constructor(status: number, code: string, message: string, fields: { path: string; message: string }[] = [], retryAfter: number | null = null) {
    super(message);
    this.name = "SiteApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: init.body instanceof FormData ? init.headers : { "content-type": "application/json", ...init.headers },
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new SiteApiError(0, "NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.");
  }
  const body = (await res.json().catch((err: Error) => {
    // Given up on while the answer was still arriving: say so, like a request given up on earlier.
    if (err.name === "AbortError") throw err;
    return null;
  })) as (T & Partial<ApiErrorBody>) | null;
  if (!res.ok) {
    const e = body?.error;
    const retry = Number(res.headers.get("retry-after"));
    throw new SiteApiError(res.status, e?.code ?? "UPSTREAM_ERROR", e?.message ?? "Something went wrong. Please try again.", e?.fields ?? [], Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  if (body === null) throw new SiteApiError(res.status, "UPSTREAM_ERROR", "The server returned an incomplete response. Please try again.");
  return body;
}

export const post = <T,>(path: string, data: unknown, signal?: AbortSignal) =>
  call<T>(path, { method: "POST", body: JSON.stringify(data), ...(signal ? { signal } : {}) });

export const sitesApi = {
  state: (businessId: string, signal?: AbortSignal) =>
    call<SiteStateResponse>(`/api/sites/${encodeURIComponent(businessId)}`, signal ? { signal } : {}),
  requestCode: (businessId: string, contact: string) => post<VerifyRequestResponse>("/api/sites/verify/request", { businessId, contact }),
  confirmCode: (businessId: string, contact: string, code: string) =>
    post<{ ok: true; site: OwnerSiteView }>("/api/sites/verify/confirm", { businessId, contact, code }),
  generate: (businessId: string, facts: IntakeFacts, signal?: AbortSignal) => post<DraftResponse>("/api/sites/generate", { businessId, facts }, signal),
  undo: (businessId: string) => post<DraftResponse>("/api/sites/undo", { businessId }),
  regenerate: (businessId: string, section: string, note?: string) =>
    post<DraftResponse>("/api/sites/regenerate", { businessId, section, ...(note ? { note } : {}) }),
  save: (businessId: string, data: { facts?: IntakeFacts; copy?: SiteCopy }) =>
    call<DraftResponse>("/api/sites/save", { method: "PUT", body: JSON.stringify({ businessId, ...data }) }),
  publish: (businessId: string) => post<{ site: OwnerSiteView; url: string }>("/api/sites/publish", { businessId }),
  takedown: (businessId: string) => post<{ ok: true; site: OwnerSiteView }>("/api/sites/takedown", { businessId }),
  upload: (businessId: string, file: File) => {
    const form = new FormData();
    form.set("businessId", businessId);
    form.set("file", file);
    return call<{ id: string; url: string }>("/api/sites/upload", { method: "POST", body: form });
  },
};

/** "Try again in 3 minutes" style text. */
export function waitText(seconds: number | null): string {
  if (!seconds) return "";
  if (seconds < 90) return `Try again in ${seconds} seconds.`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 90 ? `Try again in about ${minutes} minutes.` : `Try again in about ${Math.ceil(minutes / 60)} hours.`;
}
