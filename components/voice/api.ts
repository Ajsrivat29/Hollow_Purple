import { call, post } from "@/components/builder/api";
import type { ItemAction, SubmitOutcome, VoiceEntry, VoiceEntryResponse, VoiceInboxResponse } from "@/lib/voice/types";

type Source = VoiceEntry["source"];

export const voiceApi = {
  inbox: (signal?: AbortSignal) => call<VoiceInboxResponse>("/api/voice", signal ? { signal } : {}),
  submit: (transcript: string, source: Source) => post<SubmitOutcome>("/api/voice", { transcript, source }),
  answer: (entryId: string, answer: string, source: Source) => post<SubmitOutcome>("/api/voice/answer", { entryId, answer, source }),
  act: (change: ItemAction) => call<VoiceEntryResponse>("/api/voice/items", { method: "PATCH", body: JSON.stringify(change) }),
  remove: (entryId: string) => call<{ ok: true }>("/api/voice", { method: "DELETE", body: JSON.stringify({ entryId }) }),
};
