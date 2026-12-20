"use client";

import { Monitor, Smartphone } from "lucide-react";
import { useState } from "react";

import { cn } from "@/components/ui";

/**
 * Shows the page in a sandboxed iframe: no scripts, no forms, no top
 * navigation, and an opaque origin, so nothing in a preview can touch this app.
 */
export function Preview({ html, dirty, height = "h-[70vh] min-h-[480px]" }: { html: string; dirty: boolean; height?: string }) {
  const [device, setDevice] = useState<"phone" | "desktop">("desktop");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Preview size" className="inline-flex rounded-full border border-line bg-surface p-0.5">
          {(
            [
              ["desktop", "Desktop", Monitor],
              ["phone", "Phone", Smartphone],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={device === value}
              onClick={() => setDevice(value)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors",
                device === value ? "bg-fg text-bg" : "text-muted hover:text-fg",
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        {dirty && <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[12px] text-muted">Unsaved changes: preview only</span>}
      </div>
      <div className="overflow-hidden rounded-[22px] border border-line bg-surface-2 p-2 shadow-soft sm:p-3">
        <iframe
          title="Preview of your website"
          sandbox=""
          srcDoc={html}
          referrerPolicy="no-referrer"
          className={cn("mx-auto block w-full rounded-2xl bg-white transition-[max-width] duration-300 ease-out", height, device === "phone" ? "max-w-[390px]" : "max-w-full")}
        />
      </div>
    </div>
  );
}
