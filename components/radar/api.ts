import { call, post } from "@/components/builder/api";
import type { MessageAction, RadarBoardResponse, SendResponse, StyleResponse } from "@/lib/radar/types";

const send = <T>(url: string, method: "PATCH" | "DELETE", body: unknown) => call<T>(url, { method, body: JSON.stringify(body) });

export const radarApi = {
  board: (signal?: AbortSignal) => call<RadarBoardResponse>("/api/radar", signal ? { signal } : {}),
  check: () => post<RadarBoardResponse>("/api/radar/check", {}),
  paste: (input: { message: string; name?: string; replyTo?: string }) => post<RadarBoardResponse>("/api/radar/messages", input),
  act: (change: MessageAction) => send<RadarBoardResponse>("/api/radar/messages", "PATCH", change),
  send: (id: string, version: number, confirmed: boolean) => post<SendResponse>("/api/radar/send", { id, version, confirmed }),
  remove: (id: string) => send<RadarBoardResponse>("/api/radar/messages", "DELETE", { id }),
  wipe: () => send<RadarBoardResponse>("/api/radar/data", "DELETE", { confirm: "delete" }),
  style: (sample: string, approve: boolean) => post<StyleResponse>("/api/radar/style", { sample, approve }),
  removeStyle: () => send<RadarBoardResponse>("/api/radar/style", "DELETE", {}),
  contactForm: (contactForm: boolean) => send<RadarBoardResponse>("/api/radar", "PATCH", { contactForm }),
  demo: () => post<RadarBoardResponse>("/api/radar/demo", {}),
  connectGmail: (aiAllowed: boolean) => post<{ url: string }>("/api/radar/gmail", { aiAllowed }),
  disconnectGmail: () => send<RadarBoardResponse>("/api/radar/gmail", "DELETE", {}),
};
