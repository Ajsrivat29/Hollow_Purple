import { call, post, SiteApiError, waitText } from "@/components/builder/api";
import type { AccountResponse, EmailChangeResponse, OneTapOffer, RequestCodeResponse, WhoAmI } from "@/lib/account/api";
import type { PromotionInput } from "@/lib/sites/schemas";

export const accountApi = {
  session: (signal?: AbortSignal) => call<AccountResponse>("/api/account/session", signal ? { signal } : {}),
  requestCode: (email: string) => post<RequestCodeResponse>("/api/account/request-code", { email }),
  verifyCode: (email: string, code: string) => post<AccountResponse>("/api/account/verify-code", { email, code }),
  oneTap: () => call<OneTapOffer>("/api/auth/google/onetap"),
  oneTapSignIn: (credential: string) => post<{ next: string }>("/api/auth/google/onetap", { credential }),
  me: (signal?: AbortSignal) => call<WhoAmI>("/api/auth/me", signal ? { signal } : {}),
  chooseBusiness: (businessId: string) => post<AccountResponse>("/api/account/business", { businessId }),
  logout: () => post<{ ok: true }>("/api/account/logout", {}),
  savePromotion: (input: PromotionInput) => post<AccountResponse>("/api/account/promotions", input),
  removePromotion: (businessId: string, id: string) =>
    call<AccountResponse>("/api/account/promotions", { method: "DELETE", body: JSON.stringify({ businessId, id }) }),
  requestEmailChange: (email: string) => post<EmailChangeResponse>("/api/account/change-email/request", { email }),
  confirmEmailChange: (email: string, code: string) => post<AccountResponse>("/api/account/change-email/confirm", { email, code }),
};

/** True when the server no longer recognises the session. */
export const signedOut = (err: unknown) => err instanceof SiteApiError && err.status === 401;

/** What to tell the person about a failed request. */
export function describeError(err: unknown): string {
  if (!(err instanceof SiteApiError)) return "Something went wrong. Please try again.";
  if (err.code === "VALIDATION_FAILED") return err.fields[0]?.message ?? err.message;
  return err.status === 429 ? `${err.message} ${waitText(err.retryAfter)}`.trim() : err.message;
}
