"use client";

import { AlertTriangle, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Card, Notice, TextAreaField, TextField, secondaryButton } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";
import type { CheckIssue, SiteCopy } from "@/lib/sites/schemas";

type Section = "hero" | "about" | "services" | "cta" | "meta";

interface Props {
  copy: SiteCopy;
  hasServices: boolean;
  issues: CheckIssue[];
  criticReasons: string[];
  reviewed: boolean | undefined;
  busy: string | null;
  onEdit: (patch: Partial<SiteCopy>) => void;
  onRegenerate: (section: Section, note: string) => void;
}

function RewriteButton({ section, label, busy, onRegenerate }: { section: Section; label: string; busy: string | null; onRegenerate: (s: Section, note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const working = busy === `regen:${section}`;
  return (
    <div className="mt-1 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={secondaryButton + " h-9 px-4 text-[13px]"} disabled={Boolean(busy)} onClick={() => onRegenerate(section, note.trim())} aria-label={`Rewrite the ${label}`}>
          {working ? <Spinner /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
          {working ? "Rewriting…" : "Rewrite"}
        </button>
        <button type="button" className="text-[13px] font-medium text-accent underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide style note" : "Add a style note"}
        </button>
      </div>
      {open && (
        <TextField label="Style note for the rewrite" optional maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: shorter, more casual" hint="A hint about tone only. The rules about facts still apply." />
      )}
    </div>
  );
}

export function IssuesList({ issues }: { issues: CheckIssue[] }) {
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  if (!issues.length) return null;
  return (
    <div className="flex flex-col gap-3">
      {errors.length > 0 && (
        <Notice tone="error" title={`${errors.length} ${errors.length === 1 ? "thing needs" : "things need"} fixing before you can publish`}>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {errors.map((i, n) => (
              <li key={`${i.code}-${n}`}>{i.message}</li>
            ))}
          </ul>
        </Notice>
      )}
      {warnings.length > 0 && (
        <Notice tone="warn" title="Worth a look">
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {warnings.map((i, n) => (
              <li key={`${i.code}-${n}`}>{i.message}</li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}

export function ReviewPanel({ copy, hasServices, issues, criticReasons, reviewed, busy, onEdit, onRegenerate }: Props) {
  const hasErrors = issues.some((i) => i.severity === "error");
  return (
    <div className="flex flex-col gap-5">
      {!hasErrors && reviewed !== false && (
        <Notice tone="ok" title="Every check passed">
          <p className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
            <span>Your name, phone, address, hours and prices on the page match what you entered, and nothing was added that you didn’t say.</span>
          </p>
        </Notice>
      )}
      {reviewed === false && (
        <Notice tone="warn" title="Please read this page carefully">
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>Our automatic review wasn’t available this time. The fact checks still ran, but a person should read the wording before you publish.</span>
          </p>
        </Notice>
      )}
      <IssuesList issues={issues} />
      {criticReasons.length > 0 && hasErrors && (
        <Notice tone="info" title="What the reviewer noticed">
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {criticReasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Notice>
      )}

      <Card>
        <h3 className="text-lg font-semibold tracking-tight">Top of the page</h3>
        <div className="mt-3 flex flex-col gap-3">
          <TextField label="Headline" maxLength={90} value={copy.heroHeadline} onChange={(e) => onEdit({ heroHeadline: e.target.value })} />
          <TextField label="Line under the headline" optional maxLength={220} value={copy.heroSubheadline} onChange={(e) => onEdit({ heroSubheadline: e.target.value })} />
          <TextField label="Main button text" maxLength={30} value={copy.ctaLabel} onChange={(e) => onEdit({ ctaLabel: e.target.value })} hint="Goes to your menu or booking link, your phone, or your email, whichever you gave." />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6">
          <RewriteButton section="hero" label="headline" busy={busy} onRegenerate={onRegenerate} />
          <RewriteButton section="cta" label="button text" busy={busy} onRegenerate={onRegenerate} />
        </div>
      </Card>

      <Card>
        <h3 className="text-lg font-semibold tracking-tight">About section</h3>
        <div className="mt-3 flex flex-col gap-3">
          <TextField label="Section title" optional maxLength={60} value={copy.aboutTitle} onChange={(e) => onEdit({ aboutTitle: e.target.value })} />
          {[0, 1, 2].map((i) =>
            i < copy.aboutParagraphs.length || i === copy.aboutParagraphs.length ? (
              <TextAreaField
                key={i}
                label={`Paragraph ${i + 1}`}
                optional={i > 0 || copy.aboutParagraphs.length === 0}
                rows={3}
                maxLength={600}
                value={copy.aboutParagraphs[i] ?? ""}
                onChange={(e) => {
                  const next = [...copy.aboutParagraphs];
                  next[i] = e.target.value;
                  onEdit({ aboutParagraphs: next.filter((p, j) => p.trim() || j < i) });
                }}
              />
            ) : null,
          )}
        </div>
        <RewriteButton section="about" label="about section" busy={busy} onRegenerate={onRegenerate} />
      </Card>

      {hasServices && (
        <Card>
          <h3 className="text-lg font-semibold tracking-tight">Your list of items</h3>
          <div className="mt-3">
            <TextField label="Short intro" optional maxLength={220} value={copy.servicesIntro} onChange={(e) => onEdit({ servicesIntro: e.target.value })} hint="Names and prices come from your details, not from here." />
          </div>
          <RewriteButton section="services" label="items section" busy={busy} onRegenerate={onRegenerate} />
        </Card>
      )}

      <Card>
        <h3 className="text-lg font-semibold tracking-tight">How it appears in search</h3>
        <div className="mt-3">
          <TextAreaField label="Search description" rows={2} maxLength={170} value={copy.metaDescription} onChange={(e) => onEdit({ metaDescription: e.target.value })} />
        </div>
        <RewriteButton section="meta" label="search description" busy={busy} onRegenerate={onRegenerate} />
      </Card>

      {hasErrors && (
        <p className="flex items-start gap-2 text-[13px] text-muted">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Edit the wording above or the details on the previous step, then save. Publishing unlocks once every check passes.
        </p>
      )}
    </div>
  );
}
