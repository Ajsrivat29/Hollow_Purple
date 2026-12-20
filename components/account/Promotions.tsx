"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { accountApi, describeError, signedOut } from "@/components/account/api";
import { SiteApiError } from "@/components/builder/api";
import { Notice, primaryButton, secondaryButton, TextAreaField, TextField } from "@/components/builder/fields";
import { usePaged } from "@/components/dashboard/parts";
import { cn, Spinner } from "@/components/ui";
import type { AccountBusiness, AccountView } from "@/lib/account/api";
import { formatExpiry } from "@/lib/format";
import { PROMOTION_LIMITS, promotionInputSchema } from "@/lib/sites/schemas";

type Promotion = AccountBusiness["promotions"][number];

const small = "h-9 px-4 text-[13px]";
const empty = { title: "", description: "", code: "", endsOn: "" };

interface Props {
  business: AccountBusiness;
  onAccount: (account: AccountView) => void;
  onSignedOut: () => void;
}

/** The owner's promotions: add, change and remove what the listing shows. */
export function Promotions({ business, onAccount, onSignedOut }: Props) {
  /** null: closed. "new" or a promotion's id: the form is open. */
  const [editing, setEditing] = useState<string | null>(null);
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // Into the form when it opens, and back to "Add" when it closes.
  useEffect(() => {
    if (editing) form.current?.querySelector("input")?.focus();
    else if (wasEditing.current) addButton.current?.focus();
    wasEditing.current = Boolean(editing);
  }, [editing]);

  const full = business.promotions.filter((p) => p.running).length >= PROMOTION_LIMITS.perBusiness;
  // Running ones first, so a long history never hides them.
  const list = usePaged([...business.promotions].sort((a, b) => Number(b.running) - Number(a.running)), 4);

  function open(promotion?: Promotion) {
    setValues(promotion ? { title: promotion.title, description: promotion.description, code: promotion.code ?? "", endsOn: promotion.endsOn } : empty);
    setErrors({});
    setError(null);
    setRemoving(null);
    setEditing(promotion?.id ?? "new");
  }

  function fail(err: unknown) {
    if (signedOut(err)) return onSignedOut();
    if (err instanceof SiteApiError && err.fields.length) setErrors(Object.fromEntries(err.fields.map((f) => [f.path, f.message])));
    else setError(describeError(err));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const input = { businessId: business.businessId, ...(editing && editing !== "new" ? { id: editing } : {}), ...values };
    const parsed = promotionInputSchema.safeParse(input);
    setError(null);
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        found[key] ??= values[key as keyof typeof values]?.trim() ? issue.message : "Fill this in.";
      }
      setErrors(found);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onAccount((await accountApi.savePromotion(parsed.data)).account);
      setEditing(null);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      onAccount((await accountApi.removePromotion(business.businessId, id)).account);
      setRemoving(null);
      if (editing === id) setEditing(null);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  return (
    <div className="mt-1.5 flex flex-col gap-2.5 text-[14px]">
      {business.promotions.length === 0 && business.offers.length === 0 && <p className="text-muted">No promotions are showing on your listing.</p>}
      {business.awaitingReview && business.promotions.length > 0 && <p className="text-muted">These appear on your listing once your claim is approved.</p>}

      {business.promotions.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Your promotions">
          {list.shown.map((p) => (
            <li key={p.id} className="rounded-xl bg-surface-2 p-3">
              <p className="font-semibold break-words">{p.title}</p>
              <p className="break-words text-muted">{p.description}</p>
              <p className="mt-1 text-[13px] text-muted">
                {p.running ? "Ends" : "Ended"} {formatExpiry(p.expiresAt)}
                {p.code && <> · Code {p.code}</>}
              </p>
              {removing === p.id ? (
                <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${p.title}`}>
                  <span className="text-[13px] font-medium">Remove this promotion?</span>
                  <button type="button" className={cn(secondaryButton, small, "text-danger")} onClick={() => void remove(p.id)} disabled={busy}>
                    {busy && <Spinner />}
                    Yes, remove
                  </button>
                  <button type="button" className={cn(secondaryButton, small)} onClick={() => setRemoving(null)} disabled={busy}>
                    Keep it
                  </button>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={cn(secondaryButton, small)} onClick={() => open(p)} disabled={busy} aria-label={`Edit ${p.title}`}>
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button type="button" className={cn(secondaryButton, small)} onClick={() => setRemoving(p.id)} disabled={busy} aria-label={`Remove ${p.title}`}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {list.button}

      {business.offers.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Other offers on your listing">
          {business.offers.map((offer) => (
            <li key={`${offer.title}|${offer.code ?? ""}`} className="rounded-xl border border-line p-3">
              <p className="font-semibold break-words">{offer.title}</p>
              <p className="break-words text-muted">{offer.description}</p>
              <p className="mt-1 text-[13px] text-muted">Added by Essex Local</p>
            </li>
          ))}
        </ul>
      )}

      {error && <Notice tone="error">{error}</Notice>}

      {editing ? (
        <form ref={form} onSubmit={save} noValidate className="flex flex-col gap-3 rounded-xl border border-line p-3" aria-label={editing === "new" ? "New promotion" : "Edit promotion"}>
          <TextField label="Title" maxLength={PROMOTION_LIMITS.title} value={values.title} onChange={set("title")} error={errors.title} placeholder="10% off your first visit" />
          <TextAreaField label="Details" rows={2} maxLength={PROMOTION_LIMITS.description} value={values.description} onChange={set("description")} error={errors.description} />
          <TextField label="Code" optional maxLength={PROMOTION_LIMITS.code} value={values.code} onChange={set("code")} error={errors.code} autoCapitalize="characters" spellCheck={false} />
          <TextField label="Last day" type="date" value={values.endsOn} onChange={set("endsOn")} error={errors.endsOn} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={cn(primaryButton, "h-10 text-[14px]")} disabled={busy}>
              {busy && <Spinner />}
              Save promotion
            </button>
            <button type="button" className={cn(secondaryButton, "h-10 text-[14px]")} onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : full ? (
        <p className="text-muted">You can run {PROMOTION_LIMITS.perBusiness} promotions at once.</p>
      ) : (
        <div>
          <button ref={addButton} type="button" className={cn(secondaryButton, "h-10 text-[14px]")} onClick={() => open()}>
            <Plus className="size-4" aria-hidden="true" />
            Add a promotion
          </button>
        </div>
      )}
    </div>
  );
}
