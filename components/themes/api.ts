import { call, post } from "@/components/builder/api";
import type { ThemesState } from "@/lib/themes/types";

export const themesApi = {
  state: (signal?: AbortSignal) => call<{ state: ThemesState }>("/api/themes", signal ? { signal } : {}),
  refresh: () => post<{ state: ThemesState }>("/api/themes", { action: "refresh" }),
};
