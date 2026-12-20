"use client";

import { Check, Copy, Undo2, WandSparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { Notice, primaryButton, textareaClass } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import type { InsightsView, InsightView } from "@/lib/analytics/types";
import { DATA_PATH } from "@/lib/dashboard/tabs";
import { analyticsApi } from "./api";
import { AiTag, Numbers, Panel, smallButton } from "./parts";
import type { InsightsState } from "./sections";

interface Props {
  insights: InsightsState;
  onRetry: () => void;
  onInsights: (view: InsightsView) => void;
  /** A promotion was added or removed, so the numbers need loading again. */
  onDataChanged: () => void;
  onSignedOut: () => void;
}

function Draft({ text }: { text: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="mt-2">
      <textarea readOnly aria-label="Draft to copy" className={cn(textareaClass, "min-h-28 text-[14px]")} value={text} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className={cn(smallButton, "mt-1.5")} onClick={copy}>
        {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
      <p role="status" className="sr-only">
        {copied ? "Copied to the clipboard." : ""}
      </p>
      {copied === false && <p className="mt-1 text-[13px] text-muted">Couldn’t copy automatically. Select the text and copy it.</p>}
    </div>
  );
}

function Item({ item, ai, onInsights, onDataChanged, onSignedOut }: { item: InsightView; ai: boolean } & Omit<Props, "insights" | "onRetry">) {
  const [busy, setBusy] = useState<"act" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function run(kind: "act" | "undo") {
    // "Show me how" only needs to take the owner to the upload form.
    if (item.action.type === "connect_data") return router.push(DATA_PATH);
    setBusy(kind);
    setError(null);
    try {
      const { insights } = await (kind === "act" ? analyticsApi.act(item.id) : analyticsApi.undo(item.id));
      onInsights(insights);
      if (item.action.type === "create_promotion") onDataChanged();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="min-w-0 rounded-2xl border border-line p-4">
      <article aria-label={item.title}>
        <h3 className="text-[16px] font-semibold">{item.title}</h3>
        <p className="mt-1 text-[15px]">{item.text}</p>
        <div className="mt-1.5">
          <AiTag ai={ai} label={ai ? "AI generated" : "Automatic"} />
        </div>
        <Numbers facts={item.facts} />

        {item.done ? (
          <div className="mt-2.5">
            <p className="flex items-start gap-1.5 text-[14px] font-medium" role="status">
              <Check className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
              {item.done.message}
            </p>
            {item.done.draft && <Draft text={item.done.draft} />}
            {item.done.canUndo && (
              <button type="button" className={cn(smallButton, "mt-2")} onClick={() => run("undo")} disabled={busy !== null}>
                {busy === "undo" ? <Spinner /> : <Undo2 className="size-4" aria-hidden="true" />}
                Undo
              </button>
            )}
          </div>
        ) : (
          <div className="mt-2.5">
            <p className="text-[13px] text-muted">{item.action.preview}</p>
            <button type="button" className={cn(primaryButton, "mt-2 h-10 text-[14px]")} onClick={() => run("act")} disabled={busy !== null} aria-label={`${item.action.label}: ${item.title}`}>
              {busy === "act" ? <Spinner /> : <WandSparkles className="size-4" aria-hidden="true" />}
              {busy === "act" ? "Working…" : item.action.label}
            </button>
          </div>
        )}
        {error && (
          <div className="mt-2">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
      </article>
    </li>
  );
}

/** The week's to-do list. Each one says what its button will do before it's pressed. */
export function Recommendations({ insights, onRetry, ...rest }: Props) {
  const { view, error } = insights;
  return (
    <Panel title="What to do this week" intro={view ? view.label : error ? undefined : "Looking at your numbers…"}>
      {view ? (
        view.insights.length ? (
          <ol className="mt-3 grid items-start gap-3 lg:grid-cols-3">
            {view.insights.map((item) => (
              <Item key={item.id} item={item} ai={view.mode === "ai"} {...rest} />
            ))}
          </ol>
        ) : (
          <p className="mt-3 text-[15px]">Nothing needs doing yet. Connect a source in Settings and suggestions will appear here.</p>
        )
      ) : error ? (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
          <button type="button" className={cn(smallButton, "mt-2")} onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-3 lg:grid-cols-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-56 rounded-2xl border border-line p-4">
              <div className="h-5 w-2/3 animate-pulse rounded-full bg-surface-2" />
              <div className="mt-2 h-4 w-full animate-pulse rounded-full bg-surface-2" />
              <div className="mt-2 h-9 w-32 animate-pulse rounded-full bg-surface-2" />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
