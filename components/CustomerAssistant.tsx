"use client";

import { ExternalLink, MessageCircle, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Sheet } from "@/components/Sheet";
import { primaryButton, TextAreaField } from "@/components/builder/fields";
import type { CustomerToolRequest, CustomerToolResult, EvidenceFact } from "@/lib/customer-tools";
import { telHref } from "@/lib/format";

function useCustomerTool(tool: CustomerToolResult["tool"]) {
  const [result, setResult] = useState<CustomerToolResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function ask(input: CustomerToolRequest) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/customer-tools", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error?.message || "Couldn't check this question. Try again.");
      if (payload?.tool !== tool) throw new Error("The answer was missing. Try again.");
      if (!controller.signal.aborted) setResult(payload);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn't check this question. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { result, error, busy, ask };
}

function QuestionForm({ label, placeholder, button, busy, onAsk }: {
  label: string; placeholder: string; button: string; busy: boolean; onAsk: (question: string) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("question");
    if (!(field instanceof HTMLTextAreaElement)) return;
    const question = field.value.trim();
    if (question.length < 5) {
      field.setCustomValidity("Enter a question with at least 5 characters.");
      field.reportValidity();
      return;
    }
    onAsk(question);
  }

  return <form onSubmit={submit} className="space-y-3">
    <TextAreaField label={label} name="question" placeholder={placeholder} required minLength={5} maxLength={300} disabled={busy}
      onChange={(event) => event.currentTarget.setCustomValidity("")} />
    <button type="submit" className={primaryButton} disabled={busy}>{busy ? "Checking listings…" : button}</button>
  </form>;
}

function Sources({ facts }: { facts: EvidenceFact[] }) {
  if (!facts.length) return null;
  return <details className="mt-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm">
    <summary className="cursor-pointer font-semibold text-fg">What the directory says</summary>
    <ul className="mt-3 space-y-3 text-sm leading-relaxed text-muted">
      {facts.map((fact) => <li key={fact.id}>
        <p className="font-medium text-fg">{fact.label}</p>
        <p className="break-words">{fact.value}</p>
        {fact.source && <a href={fact.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-accent underline">
          View source<ExternalLink className="size-3" aria-hidden="true" />
        </a>}
      </li>)}
    </ul>
  </details>;
}

export function CustomerMatchSheet({ open, ids, onClose }: { open: boolean; ids: string[]; onClose: () => void }) {
  return <Sheet open={open} onClose={onClose} labelledBy="customer-match-title">
    <CustomerMatch ids={ids} onClose={onClose} />
  </Sheet>;
}

function CustomerMatch({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { result, busy, error, ask } = useCustomerTool("match");
  return <div className="min-h-0 flex-1 overflow-y-auto p-6 sm:p-8">
    <div className="flex items-start justify-between gap-4">
      <span className="rounded-2xl bg-accent-soft p-3 text-accent"><Sparkles className="size-5" aria-hidden="true" /></span>
      <button data-autofocus type="button" onClick={onClose} aria-label="Close listing comparison" className="rounded-full border border-line p-2 text-muted hover:text-fg"><X className="size-4" aria-hidden="true" /></button>
    </div>
    <h2 id="customer-match-title" className="mt-5 font-display text-3xl text-fg">Compare these listings</h2>
    <p className="mt-2 mb-5 text-sm leading-relaxed text-muted">Compare the first {ids.length} results using their listed hours, contact details and published offers.</p>
    {ids.length >= 2 ? <QuestionForm label="What matters for your visit?" placeholder="Which have Saturday hours and a phone I can call?" button="Compare listings" busy={busy}
      onAsk={(question) => void ask({ tool: "match", places: ids, question })} /> : <p className="text-sm text-muted">Find at least two results to compare.</p>}
    {busy && <p role="status" className="mt-3 text-sm text-muted">Matching options and checking the claims against your results.</p>}
    {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    {result?.tool === "match" && <div className="mt-5 space-y-3" aria-live="polite">
      {result.matches.map(({ id, name, note, facts }) => <article key={id} className="rounded-2xl border border-line bg-surface-2 p-4">
        <h3 className="font-semibold text-fg">{name}</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted">{note}</p>
        <Sources facts={facts} />
      </article>)}
      {result.gap && <p className="rounded-xl bg-accent-soft p-3 text-sm text-fg">{result.gap}</p>}
    </div>}
  </div>;
}

export function CustomerVisitQuestion({ placeId, phone }: { placeId: string; phone: string | null }) {
  const { result, busy, error, ask } = useCustomerTool("visit");
  return <details className="rounded-2xl border border-line bg-surface-2 p-4">
    <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-fg [&::-webkit-details-marker]:hidden">
      <MessageCircle className="size-4 text-accent" aria-hidden="true" /> Ask before you go
    </summary>
    <div className="mt-4">
      <QuestionForm label="Ask about hours, contact or offer terms" placeholder="Does the listed offer say it works on weekends?" button="Check the listing" busy={busy}
        onAsk={(question) => void ask({ tool: "visit", placeId, question })} />
      {busy && <p role="status" className="mt-3 text-sm text-muted">Checking the listing and reviewing the answer.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {result?.tool === "visit" && <div className="mt-4 border-t border-line pt-4 text-sm leading-relaxed" aria-live="polite">
        <p className="font-semibold text-accent">{result.status === "supported" ? "Supported by the listing" : "Needs confirmation"}</p>
        <p className="mt-1 text-fg">{result.answer}</p>
        <Sources facts={result.facts} />
        {result.followUp && <div className="mt-3 text-muted"><p><strong className="text-fg">Ask the business</strong></p><p>{result.followUp}</p>
          {phone && <a href={telHref(phone)} className="mt-1 inline-block text-accent underline">Call {phone}</a>}
        </div>}
      </div>}
    </div>
  </details>;
}
