"use client";

import { useState } from "react";

import { SiteApiError } from "@/components/builder/api";
import { Notice, dangerButton, secondaryButton } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";
import Link from "next/link";

/** Confirms, then removes an unclaimed draft page. Anyone can do this; it only affects unclaimed drafts. */
export function OptOutForm({ slug }: { slug: string }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "error">("ask");
  const [message, setMessage] = useState("");

  async function go() {
    setState("busy");
    try {
      const res = await fetch("/api/sites/optout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug }) });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new SiteApiError(res.status, "ERR", body?.error?.message ?? "Something went wrong.");
      }
      setState("done");
    } catch (err) {
      setMessage(err instanceof SiteApiError ? err.message : "Something went wrong. Please try again.");
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <Notice tone="ok" title="This page has been removed">
        <p>It won’t be shown again unless the business owner chooses to claim it.</p>
        <p className="mt-3">
          <Link href="/" className="font-semibold text-accent underline underline-offset-2">
            Back to Essex Local
          </Link>
        </p>
      </Notice>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {state === "error" && <Notice tone="error">{message}</Notice>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={dangerButton} disabled={state === "busy"} onClick={() => void go()}>
          {state === "busy" && <Spinner />}
          Remove this page
        </button>
        <Link href={`/b/${slug}`} className={secondaryButton}>
          Keep it
        </Link>
      </div>
    </div>
  );
}
