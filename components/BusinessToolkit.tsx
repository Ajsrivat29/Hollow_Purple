"use client";

import { Handshake, MapPin, Megaphone } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Field, inputClass, primaryButton, secondaryButton, TextField } from "@/components/builder/fields";
import { partnershipGoals, type BusinessToolRequest, type BusinessToolResult } from "@/lib/business-tools";
import type { ApiErrorBody } from "@/lib/types";

function useBusinessTool<T extends BusinessToolResult["tool"]>(tool: T) {
  const [result, setResult] = useState<Extract<BusinessToolResult, { tool: T }> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(input: Extract<BusinessToolRequest, { tool: T }>) {
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const res = await fetch("/api/business-tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await res.json().catch(() => null) as BusinessToolResult | ApiErrorBody | null;
      if (!res.ok) {
        throw new Error(data && "error" in data ? data.error.message : "Couldn't finish the draft. Try again.");
      }
      if (!data || !("tool" in data) || data.tool !== tool) throw new Error("The draft was missing. Try again.");
      setResult(data as Extract<BusinessToolResult, { tool: T }>);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't finish the draft. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return { result, error, busy, run };
}

function CopyDraft({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("");
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" className={secondaryButton} onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setStatus("Copied");
        } catch {
          setStatus("Select the draft text to copy it.");
        }
      }}>{label}</button>
      <span role="status" className="text-sm text-muted">{status}</span>
    </div>
  );
}

function ToolPanel({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-[22px] border border-line bg-surface p-5 shadow-soft sm:p-6">
      <div className="mb-4 inline-flex rounded-xl bg-accent-soft p-2.5 text-accent">{icon}</div>
      <h2 className="font-display text-2xl leading-tight font-semibold text-fg">{title}</h2>
      <p className="mt-1 mb-5 text-sm leading-relaxed text-muted">{description}</p>
      {children}
    </section>
  );
}

function PartnerTool({ businessId }: { businessId: string }) {
  const { result, error, busy, run } = useBusinessTool("partner");
  const [goal, setGoal] = useState<keyof typeof partnershipGoals>("weekday");
  return (
    <ToolPanel icon={<Handshake className="size-5" aria-hidden="true" />} title="Find a cross-promotion partner"
      description="Find a nearby independent shop and get a collaboration idea plus a message you can send.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run({ tool: "partner", businessId, goal }); }}>
        <Field label="What are you trying to do?">
          {({ id }) => (
            <select id={id} className={inputClass} value={goal} disabled={busy} onChange={(e) => setGoal(e.target.value as typeof goal)}>
              {Object.entries(partnershipGoals).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}
        </Field>
        <button type="submit" className={primaryButton} disabled={busy}>{busy ? "Finding and checking…" : "Find a partner"}</button>
      </form>
      {busy && <p role="status" className="mt-3 text-sm text-muted">Checking the local directory and reviewing the idea.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {result && (
        <div className="mt-6 break-words rounded-2xl border border-line bg-surface-2 p-4" aria-live="polite">
          <h3 className="font-semibold text-fg">{result.partner.name}</h3>
          <p className="mt-1 text-sm text-muted">
            {[result.partner.category, `${(result.partner.meters / 1_609.344).toFixed(1)} mi away · straight line`].filter(Boolean).join(" · ")}
          </p>
          <a href={result.partner.directionsUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-sm text-accent underline">
            {result.partner.address || "View location"}
          </a>
          <p className="mt-4 text-sm leading-relaxed text-fg">{result.idea}</p>
          <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-muted">{result.pitch}</p>
          <CopyDraft text={result.pitch} label="Copy message" />
        </div>
      )}
    </ToolPanel>
  );
}

function PromotionTool({ businessId }: { businessId: string }) {
  const { result, error, busy, run } = useBusinessTool("promotion");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run({ tool: "promotion", businessId, offer: String(values.get("offer")),
      availability: String(values.get("availability")), restrictions: String(values.get("restrictions")) });
  }
  return (
    <ToolPanel icon={<Megaphone className="size-5" aria-hidden="true" />} title="Draft a slow-hour promotion"
      description="Turn your exact deal terms into a post you can review and copy.">
      <form className="space-y-4" onSubmit={submit}>
        <fieldset disabled={busy} className="space-y-4">
          <TextField label="Offer" name="offer" placeholder="$2 off any latte" required minLength={5} maxLength={150} />
          <TextField label="When it runs" name="availability" placeholder="Tuesdays, 2–4 pm" required minLength={3} maxLength={100} />
          <TextField label="Restrictions" name="restrictions" placeholder="In-store only, one per customer" maxLength={150} optional />
          <button type="submit" className={primaryButton}>{busy ? "Drafting and checking…" : "Draft promotion"}</button>
        </fieldset>
      </form>
      {busy && <p role="status" className="mt-3 text-sm text-muted">Reviewing the draft against your offer terms.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {result && (
        <div className="mt-6 break-words rounded-2xl border border-line bg-surface-2 p-4" aria-live="polite">
          <p className="whitespace-pre-line text-sm leading-relaxed text-fg">{result.post}</p>
          <CopyDraft text={result.post} label="Copy post" />
        </div>
      )}
    </ToolPanel>
  );
}

export function BusinessToolkit({ business }: { business: { id: string; name: string; address: string } }) {
  return (
    <>
      <header className="local-hero mb-6 rounded-[24px] border border-line bg-surface px-6 py-7 text-fg sm:px-9 sm:py-9">
        <h1 className="font-display leading-tight tracking-tight">
          <span className="mb-2 block font-sans text-xs font-semibold tracking-wide text-clay">Business tools for </span>
          <span className="block text-3xl wrap-anywhere sm:text-5xl">{business.name}</span>
        </h1>
        {business.address && <p className="mt-3 flex items-center gap-2 text-sm text-muted"><MapPin className="size-4 shrink-0" aria-hidden="true" />{business.address}</p>}
      </header>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <PartnerTool businessId={business.id} />
        <PromotionTool businessId={business.id} />
      </div>
    </>
  );
}
