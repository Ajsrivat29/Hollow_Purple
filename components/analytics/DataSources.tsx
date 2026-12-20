"use client";

import { Trash2, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { Card } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { CSV_EXAMPLES, type SourceStatus, type UploadSource } from "@/lib/analytics/types";
import { analyticsApi } from "./api";
import { OriginBadge, smallButton, SOURCES_ANCHOR } from "./parts";

const MAX_BYTES = 900_000;

interface Changes {
  onDataChanged: () => void;
  onSignedOut: () => void;
}

function Source({ source, onDataChanged, onSignedOut }: { source: SourceStatus } & Changes) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = source.id as UploadSource;

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ tone: "ok", text: await work() });
      onDataChanged();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setMessage({ tone: "error", text: describeError(err) });
    } finally {
      setBusy(false);
    }
  }

  function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so choosing the same file again still counts
    if (!file) return;
    if (file.size > MAX_BYTES) return setMessage({ tone: "error", text: "That file is too large. Keep it under 900 KB." });
    run(async () => {
      const { imported, skipped } = await analyticsApi.importCsv(id, await file.text());
      return `Added ${imported.toLocaleString("en-US")} rows.${skipped ? ` Left out ${skipped} older than 180 days or in the future.` : ""}`;
    });
  }

  return (
    <li className="py-4 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold">{source.label}</h3>
        <OriginBadge origin={source.origin} />
      </div>
      <p className="mt-1 text-[13px] text-muted">{source.detail}</p>
      {source.canUpload && (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={chosen} data-testid={`file-${id}`} />
            <button type="button" className={smallButton} onClick={() => input.current?.click()} disabled={busy} aria-label={`Upload CSV for ${source.label}`}>
              {busy ? <Spinner /> : <Upload className="size-4" aria-hidden="true" />}
              Upload CSV
            </button>
            {source.origin === "upload" &&
              (confirming ? (
                <>
                  <button
                    type="button"
                    className={cn(smallButton, "border-danger/40 text-danger")}
                    disabled={busy}
                    onClick={() => {
                      setConfirming(false);
                      run(async () => {
                        await analyticsApi.removeImport(id);
                        return "Upload removed.";
                      });
                    }}
                  >
                    Yes, remove it
                  </button>
                  <button type="button" className={smallButton} onClick={() => setConfirming(false)}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" className={smallButton} onClick={() => setConfirming(true)} disabled={busy} aria-label={`Remove upload for ${source.label}`}>
                  <Trash2 className="size-4" aria-hidden="true" />
                  Remove upload
                </button>
              ))}
          </div>
          <details className="mt-2 text-[13px]">
            <summary className="cursor-pointer rounded-md font-medium text-muted hover:text-fg">What the file should look like</summary>
            <pre tabIndex={0} role="group" aria-label={`Example file for ${source.label}`} className="mt-1.5 overflow-x-auto rounded-xl bg-surface-2 p-3 font-mono text-[12px] leading-relaxed">{CSV_EXAMPLES[id]}</pre>
            <a className="mt-1.5 inline-block font-medium text-accent underline underline-offset-2" download={`${id}-example.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(`${CSV_EXAMPLES[id]}\n`)}`}>
              Download this example
            </a>
          </details>
        </>
      )}
      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={cn("mt-2 text-[13px] font-medium", message.tone === "error" && "text-danger")}>
          {message.text}
        </p>
      )}
    </li>
  );
}

/** Where every number comes from, and how to add what's missing. */
export function DataSources({ sources, ...changes }: { sources: SourceStatus[] } & Changes) {
  return (
    <Card>
      <section id={SOURCES_ANCHOR} tabIndex={-1} aria-labelledby={`${SOURCES_ANCHOR}-title`} className="outline-none">
        <h2 id={`${SOURCES_ANCHOR}-title`} className="text-[19px] font-semibold tracking-tight">
          Your data
        </h2>
        <p className="mt-1 text-[14px] text-muted">Where each number comes from. Only you can see it.</p>
        <ul className="mt-1 divide-y divide-line">
          {sources.map((source) => (
            <Source key={source.id} source={source} {...changes} />
          ))}
        </ul>
      </section>
    </Card>
  );
}
