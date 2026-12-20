import { call, post } from "@/components/builder/api";
import type { AssistFeature, AssistState, AssistView } from "@/lib/assist/types";

export const assistApi = {
  state: <F extends AssistFeature>(feature: F, promotionId?: string, signal?: AbortSignal) =>
    call<{ state: AssistState<F> }>(`/api/assist/${feature}${promotionId ? `?promotionId=${encodeURIComponent(promotionId)}` : ""}`, signal ? { signal } : {}),
  run: <F extends AssistFeature>(feature: F, input: { request?: string; promotionId?: string }) =>
    post<{ result: AssistView[F] }>(`/api/assist/${feature}`, { action: "run", ...input }),
  approve: (title: string, description: string) => post<{ result: AssistView["quiet"] }>("/api/assist/quiet", { action: "approve", title, description }),
  undo: () => post<{ result: AssistView["quiet"] }>("/api/assist/quiet", { action: "undo" }),
};
