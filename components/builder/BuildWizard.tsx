"use client";

import { Check, ExternalLink, Pencil, Sparkles, Undo2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { SiteApiError, sitesApi, waitText } from "@/components/builder/api";
import { Card, dangerButton, Notice, primaryButton, secondaryButton } from "@/components/builder/fields";
import { FactsForm } from "@/components/builder/FactsForm";
import { Preview } from "@/components/builder/Preview";
import { ReviewPanel } from "@/components/builder/ReviewPanel";
import { VerifyStep } from "@/components/builder/VerifyStep";
import { Spinner, cn } from "@/components/ui";
import { announceAuth } from "@/lib/account/events";
import type { DraftResponse, OwnerSiteView, SiteStateResponse } from "@/lib/sites/api";
import { assetUrlFor } from "@/lib/sites/format";
import { emptyForm, factsToForm, prefillFromPlace, validateForm, type FormState } from "@/lib/sites/prefill";
import { renderSite } from "@/lib/sites/render";
import type { CheckIssue, SiteCopy, SiteDraft } from "@/lib/sites/schemas";
import type { PlaceDetails, PlaceResponse } from "@/lib/types";

type Phase = "loading" | "load-error" | "verify" | "signin" | "notyours" | "details" | "building" | "review" | "unavailable";

const STEPS = ["Confirm", "Details", "Review", "Publish"] as const;

function stepIndex(phase: Phase, published: boolean): number {
  if (phase === "verify" || phase === "loading") return 0;
  if (phase === "details" || phase === "building") return 1;
  return published ? 3 : 2;
}

function Stepper({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]" aria-label="Progress">
      {STEPS.map((label, i) => (
        <li key={label} className="flex items-center gap-2" aria-current={i === current ? "step" : undefined}>
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-full text-[12px] font-semibold",
              i < current ? "bg-accent text-accent-fg" : i === current ? "bg-fg text-bg" : "bg-surface-2 text-muted",
            )}
          >
            {i < current ? <Check className="size-3.5" aria-hidden="true" /> : i + 1}
          </span>
          <span className={cn("font-medium", i === current ? "text-fg" : "text-muted")}>{label}</span>
          {i < STEPS.length - 1 && <span className="mx-1 hidden h-px w-6 bg-line-strong sm:block" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

interface UiError {
  message: string;
  wait: string;
}

const toUiError = (err: unknown): UiError =>
  err instanceof SiteApiError
    ? { message: err.message, wait: err.status === 429 || err.code === "AI_UNAVAILABLE" ? waitText(err.retryAfter ?? (err.code === "AI_UNAVAILABLE" ? 60 : null)) : "" }
    : { message: "Something went wrong. Please try again.", wait: "" };

/**
 * Next keeps a page's state when you leave it and come back. Whether this one may
 * show the claim form, or someone's draft, can have changed since, so it starts over.
 */
export function BuildWizard({ businessId }: { businessId: string }) {
  const [visit, setVisit] = useState(0);
  useLayoutEffect(() => () => setVisit((v) => v + 1), []);
  return <Wizard key={`${businessId}:${visit}`} businessId={businessId} />;
}

function Wizard({ businessId }: { businessId: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [place, setPlace] = useState<PlaceDetails | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [site, setSite] = useState<OwnerSiteView | null>(null);
  const [draft, setDraft] = useState<SiteDraft | null>(null);
  const [serverHtml, setServerHtml] = useState("");
  const [savedCopy, setSavedCopy] = useState<SiteCopy | null>(null);
  const [issues, setIssues] = useState<CheckIssue[]>([]);
  const [criticReasons, setCriticReasons] = useState<string[]>([]);
  const [reviewed, setReviewed] = useState<boolean | undefined>(undefined);
  const [canUndo, setCanUndo] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [confirmingTakedown, setConfirmingTakedown] = useState(false);
  const [copied, setCopied] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const businessName = place?.name || form.businessName || "your business";

  /* ── applying what the server sends ── */
  const applyDraft = useCallback((res: Pick<DraftResponse, "draft" | "html" | "issues" | "site"> & Partial<DraftResponse>) => {
    setDraft(res.draft);
    setSavedCopy(res.draft.copy);
    setServerHtml(res.html);
    setIssues(res.issues);
    setSite(res.site);
    setCriticReasons(res.criticReasons ?? []);
    setReviewed(res.reviewed);
    setCanUndo(Boolean(res.canUndo));
    setForm(factsToForm(res.draft.facts));
  }, []);

  const applyState = useCallback(
    (state: SiteStateResponse, placeForPrefill: PlaceDetails | null) => {
      setSite(state.site);
      if (state.draft && state.html !== null) {
        applyDraft({ draft: state.draft, html: state.html, issues: state.issues, site: state.site, ...(state.canUndo ? { canUndo: true } : {}) });
        setPhase("review");
      } else {
        if (placeForPrefill) setForm(prefillFromPlace(placeForPrefill));
        setPhase("details");
      }
    },
    [applyDraft],
  );

  /* ── first load: the business, and whether this browser is already verified ── */
  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      const [placeRes, stateRes] = await Promise.allSettled([
        fetch(`/api/place/${encodeURIComponent(businessId)}`, { signal: ctrl.signal }).then(async (r) => {
          if (!r.ok) throw new SiteApiError(r.status, "LISTING_UNAVAILABLE", "The business listing couldn’t load.");
          return ((await r.json()) as PlaceResponse).place;
        }),
        sitesApi.state(businessId, ctrl.signal),
      ]);
      if (ctrl.signal.aborted) return;
      const loadedPlace = placeRes.status === "fulfilled" ? placeRes.value : null;
      if (loadedPlace) {
        setPlace(loadedPlace);
        setForm((f) => (f.businessName ? f : prefillFromPlace(loadedPlace)));
      }
      if (stateRes.status === "fulfilled" && (loadedPlace || stateRes.value.draft)) {
        return applyState(stateRes.value, loadedPlace);
      }
      const stateError: unknown = stateRes.status === "rejected" ? stateRes.reason : null;
      if (stateError instanceof SiteApiError) {
        if (stateError.code === "OWNER_SIGN_IN") return setPhase("signin");
        if (stateError.status === 401 && loadedPlace) return setPhase("verify");
        if (stateError.status === 404 && loadedPlace) return setPhase("notyours");
      }
      const placeError: unknown = placeRes.status === "rejected" ? placeRes.reason : null;
      if (placeError instanceof SiteApiError && placeError.status === 404) return setPhase("unavailable");
      setError(toUiError(loadedPlace ? stateError : placeError));
      setPhase("load-error");
    })();
    return () => ctrl.abort();
  }, [businessId, applyState, loadAttempt]);

  /* ── move focus to the new step's heading so screen reader users know where they are ── */
  useEffect(() => {
    if (phase !== "loading") headingRef.current?.focus();
  }, [phase, editingDetails, site?.status]);

  /* ── actions ── */
  function reloadBuilder() {
    setError(null);
    setPhase("loading");
    setLoadAttempt((attempt) => attempt + 1);
  }

  async function build() {
    const result = validateForm(form);
    if (!result.ok) {
      setFormErrors(result.errors);
      setError({ message: "Please fix the highlighted details first.", wait: "" });
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    setFormErrors({});
    setError(null);
    setPhase("building");
    try {
      applyDraft(await sitesApi.generate(businessId, result.facts));
      setPhase("review");
    } catch (err) {
      setError(toUiError(err));
      setPhase("details");
    }
  }

  async function saveDetails() {
    const result = validateForm(form);
    if (!result.ok) {
      setFormErrors(result.errors);
      setError({ message: "Please fix the highlighted details first.", wait: "" });
      return;
    }
    setFormErrors({});
    setError(null);
    setBusy("save");
    try {
      applyDraft(await sitesApi.save(businessId, { facts: result.facts, ...(draft ? { copy: draft.copy } : {}) }));
      setEditingDetails(false);
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setBusy(null);
    }
  }

  async function saveCopy(): Promise<boolean> {
    if (!draft) return false;
    setError(null);
    setBusy("save");
    try {
      applyDraft(await sitesApi.save(businessId, { copy: draft.copy }));
      return true;
    } catch (err) {
      setError(toUiError(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function regenerate(section: string, note: string) {
    if (!draft) return;
    setError(null);
    setBusy(`regen:${section}`);
    try {
      // The server rewrites from its saved copy, so keep any edits first.
      if (JSON.stringify(draft.copy) !== JSON.stringify(savedCopy)) {
        applyDraft(await sitesApi.save(businessId, { copy: draft.copy }));
      }
      applyDraft(await sitesApi.regenerate(businessId, section, note));
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setBusy(null);
    }
  }

  async function undoLast() {
    setError(null);
    setBusy("undo");
    try {
      applyDraft(await sitesApi.undo(businessId));
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    setError(null);
    setBusy("publish");
    try {
      const res = await sitesApi.publish(businessId);
      setSite(res.site);
    } catch (err) {
      if (err instanceof SiteApiError && err.fields.length) {
        setIssues(err.fields.map((f) => ({ severity: "error", code: f.path, message: f.message })));
      }
      setError(toUiError(err));
    } finally {
      setBusy(null);
    }
  }

  async function takedown() {
    setError(null);
    setBusy("takedown");
    try {
      const res = await sitesApi.takedown(businessId);
      setSite(res.site);
      setConfirmingTakedown(false);
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setBusy(null);
    }
  }

  async function uploadPhoto(file: File) {
    return sitesApi.upload(businessId, file);
  }

  /* ── what the preview shows: instant while editing, the sanitized server page once saved ── */
  const dirty = Boolean(draft && savedCopy && JSON.stringify(draft.copy) !== JSON.stringify(savedCopy));
  const previewHtml = useMemo(() => {
    if (!draft) return "";
    if (!dirty) return serverHtml;
    return renderSite(draft.facts, draft.copy, draft.plan, { assetUrl: (id) => assetUrlFor(businessId, id), indexable: false }).html;
  }, [draft, dirty, serverHtml, businessId]);

  const published = site?.status === "published";
  const blockingErrors = issues.some((i) => i.severity === "error");
  const publicUrl = site?.url ? (typeof window === "undefined" ? site.url : `${window.location.origin}${site.url}`) : null;

  /* ── screens ── */
  const heading = (text: string) => (
    <h1 ref={headingRef} tabIndex={-1} className="font-display text-3xl leading-tight tracking-[-0.035em] text-balance outline-none sm:text-[2.6rem]">
      {text}
    </h1>
  );

  if (phase === "loading") {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
        <div className="h-9 w-2/3 animate-shimmer rounded-xl bg-surface-2" />
        <div className="h-5 w-1/2 animate-shimmer rounded-full bg-surface-2" />
        <div className="mt-4 h-64 animate-shimmer rounded-[22px] bg-surface-2" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  if (phase === "signin") {
    return (
      <Card className="max-w-xl">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold tracking-tight text-balance outline-none">
          Sign in to manage {place?.name ?? "this listing"}
        </h1>
        <p className="mt-2 text-[15px] text-muted">This listing is managed from its owner account. If it’s yours, sign in with your business email and open Website Studio.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/account" className={primaryButton}>
            Owner sign in
          </Link>
          <Link href="/" className={secondaryButton}>
            Back to the directory
          </Link>
        </div>
      </Card>
    );
  }

  if (phase === "notyours") {
    return (
      <Card className="max-w-xl">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold tracking-tight text-balance outline-none">
          That business isn’t open in your account
        </h1>
        <p className="mt-2 text-[15px] text-muted">If it’s another of your own businesses, switch to it on your dashboard. Otherwise sign out and sign in with its business email.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/account" className={primaryButton}>
            Your account
          </Link>
          <Link href="/" className={secondaryButton}>
            Back to the directory
          </Link>
        </div>
      </Card>
    );
  }

  if (phase === "unavailable") {
    return (
      <Card className="max-w-xl">
        {heading("We couldn’t find that business")}
        <p className="mt-2 text-[15px] text-muted">The link may be out of date. Search for your business on the map and choose “Get a free website” from its listing.</p>
        <div className="mt-4">
          <Link href="/" className={primaryButton}>
            Back to the directory
          </Link>
        </div>
      </Card>
    );
  }

  if (phase === "load-error") {
    return (
      <Card className="max-w-xl">
        {heading("The website builder couldn’t load")}
        <p className="mt-2 text-[15px] text-muted" role="alert">{error?.message}</p>
        {error?.wait && <p className="mt-1 text-sm text-muted">{error.wait}</p>}
        <button type="button" className={cn(primaryButton, "mt-4")} onClick={reloadBuilder}>Try again</button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="local-hero flex flex-col gap-3 rounded-[24px] border border-line bg-surface p-5 sm:p-7">
        <Stepper current={stepIndex(phase, published)} />
        {phase === "verify" && heading(`A free website for ${businessName}`)}
        {phase === "details" && heading(editingDetails ? "Your details" : `Tell us about ${businessName}`)}
        {phase === "building" && heading("Building your website")}
        {phase === "review" && heading(
          editingDetails ? "Edit your details" : published ? "Your website is live" : site?.status === "taken_down" ? "Your page is offline" : "Review your website",
        )}
        {phase === "verify" && <p className="max-w-2xl text-[16px] text-muted">Free for Essex County businesses. You confirm the facts, we write the page, and nothing goes live until you publish it.</p>}
      </div>

      {error && (
        <Notice tone="error" title={error.message}>
          {error.wait && <p>{error.wait}</p>}
        </Notice>
      )}

      {phase === "verify" && (
        <VerifyStep
          businessId={businessId}
          businessName={businessName}
          onVerified={() => {
            announceAuth();
            reloadBuilder();
          }}
        />
      )}

      {(phase === "details" || (phase === "review" && editingDetails)) && (
        <>
          <div className="max-w-3xl">
            <FactsForm businessId={businessId} form={form} onChange={setForm} errors={formErrors} onUpload={uploadPhoto}
              disabled={busy === "save"} uploading={uploading} onUploadingChange={setUploading} />
          </div>
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-bg/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {phase === "details" ? (
              <button type="button" className={primaryButton} onClick={() => void build()} disabled={uploading}>
                <Sparkles className="size-4" aria-hidden="true" />
                Build my website
              </button>
            ) : (
              <>
                <button type="button" className={primaryButton} onClick={() => void saveDetails()} disabled={busy === "save" || uploading}>
                  {busy === "save" && <Spinner />}
                  Save details
                </button>
                <button type="button" className={secondaryButton} onClick={() => {
                  if (draft) setForm(factsToForm(draft.facts));
                  setFormErrors({});
                  setError(null);
                  setEditingDetails(false);
                }} disabled={busy === "save" || uploading}>
                  Cancel
                </button>
              </>
            )}
            <p className="text-[13px] text-muted">{phase === "details" ? "Building takes about 5–30 seconds." : "Saving rebuilds the page and re-checks every fact."}</p>
          </div>
        </>
      )}

      {phase === "building" && (
        <Card className="max-w-xl">
          <div role="status" aria-live="polite" className="flex flex-col items-start gap-4 py-4">
            <Spinner className="size-7 text-accent" />
            <p className="text-[17px] font-semibold">Writing your page and checking every fact…</p>
            <p className="max-w-sm text-[14px] leading-relaxed text-muted">We plan the page, write three versions, check them against your details, and have a second model review the best one. Please keep this tab open.</p>
          </div>
        </Card>
      )}

      {phase === "review" && !editingDetails && draft && (
        <>
          {site?.status === "taken_down" && (
            <Notice tone="info">
              <p>
                Your draft is saved. To bring the page back, publish it from Website Studio on your{" "}
                <Link href="/dashboard/website" className="font-semibold text-accent underline underline-offset-2">
                  dashboard
                </Link>
                .
              </p>
            </Notice>
          )}

          {site?.awaitingReview && (
            <Notice tone="info" title="Waiting for review">
              <p>A person has to approve your claim before anything is published. You can keep editing in the meantime.</p>
            </Notice>
          )}
          {published && publicUrl && (
            <Notice tone="ok" title="Published">
              <p className="break-all">
                Your page is live at{" "}
                <a href={site?.url ?? "#"} className="font-semibold text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
                  {publicUrl}
                </a>
                . The map now links to it from your listing.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={site?.url ?? "#"} target="_blank" rel="noopener noreferrer" className={cn(primaryButton, "h-10")}>
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Visit your website
                </a>
                <button
                  type="button"
                  className={cn(secondaryButton, "h-10")}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(publicUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1600);
                    } catch {
                      /* clipboard unavailable */
                    }
                  }}
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
            </Notice>
          )}

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className="lg:sticky lg:top-20">
              <Preview html={previewHtml} dirty={dirty} />
            </div>
            <div className="flex flex-col gap-5">
              <ReviewPanel
                copy={draft.copy}
                hasServices={draft.facts.services.length > 0}
                issues={issues}
                criticReasons={criticReasons}
                reviewed={reviewed}
                busy={busy}
                onEdit={(patch) => setDraft({ ...draft, copy: { ...draft.copy, ...patch } })}
                onRegenerate={(s, n) => void regenerate(s, n)}
              />
            </div>
          </div>

          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-bg/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            <button type="button" className={secondaryButton} onClick={() => setEditingDetails(true)} disabled={Boolean(busy)}>
              <Pencil className="size-4" aria-hidden="true" />
              Edit details
            </button>
            <button type="button" className={secondaryButton} onClick={() => void saveCopy()} disabled={!dirty || Boolean(busy)}>
              {busy === "save" && <Spinner />}
              Save changes
            </button>
            <button type="button" className={secondaryButton} onClick={() => void undoLast()} disabled={!canUndo || dirty || Boolean(busy)} title={dirty ? "Save or discard your edits first" : undefined}>
              {busy === "undo" ? <Spinner /> : <Undo2 className="size-4" aria-hidden="true" />}
              Undo last change
            </button>
            <button type="button" className={primaryButton} onClick={() => void publish()} disabled={dirty || blockingErrors || site?.awaitingReview || Boolean(busy)}>
              {busy === "publish" && <Spinner />}
              {published ? "Publish update" : "Publish my website"}
            </button>
            {published && !confirmingTakedown && (
              <button type="button" className={cn(dangerButton, "ml-auto")} onClick={() => setConfirmingTakedown(true)} disabled={Boolean(busy)}>
                Take it down
              </button>
            )}
            {confirmingTakedown && (
              <span className="ml-auto flex flex-wrap items-center gap-2" role="group" aria-label="Confirm take down">
                <span className="text-[13px] font-medium">Remove your page from the web?</span>
                <button type="button" className={dangerButton} onClick={() => void takedown()} disabled={busy === "takedown"}>
                  {busy === "takedown" && <Spinner />}
                  Yes, take it down
                </button>
                <button type="button" className={secondaryButton} onClick={() => setConfirmingTakedown(false)}>
                  Keep it
                </button>
              </span>
            )}
            {(dirty || blockingErrors || site?.awaitingReview) && !confirmingTakedown && (
              <p className="basis-full text-[13px] text-muted">
                {dirty ? "Save your changes to re-check the page before publishing." : blockingErrors ? "Publishing unlocks once every check passes." : "Publishing unlocks once your claim is approved."}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
