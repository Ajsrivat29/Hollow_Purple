"use client";

import { ImagePlus, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";

import { Card, Field, inputBase, inputClass, Notice, secondaryButton, TextAreaField, TextField } from "@/components/builder/fields";
import { SiteApiError } from "@/components/builder/api";
import { Spinner, cn } from "@/components/ui";
import { CATEGORY_CHOICES, type FormState } from "@/lib/sites/prefill";
import { DAYS, DAY_LABELS, type Day } from "@/lib/sites/schemas";

interface Props {
  businessId: string;
  form: FormState;
  onChange: Dispatch<SetStateAction<FormState>>;
  errors: Record<string, string>;
  disabled?: boolean;
  uploading: boolean;
  onUploadingChange: (uploading: boolean) => void;
  onUpload: (file: File) => Promise<{ id: string }>;
}

const MAX_SERVICES = 24;
const MAX_PHOTOS = 6;

const timeInput = cn(inputBase, "min-w-[8.5rem] px-3");

export function FactsForm({ businessId, form, onChange, errors, disabled, uploading, onUploadingChange, onUpload }: Props) {
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => onChange((current) => ({ ...current, [key]: value }));
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function addPhotos(files: FileList | null) {
    if (!files?.length || uploading) return;
    onUploadingChange(true);
    setUploadError(null);
    const remaining = MAX_PHOTOS - form.photos.length;
    try {
      for (const file of Array.from(files).slice(0, remaining)) {
        const { id } = await onUpload(file);
        onChange((current) => ({ ...current, photos: [...current.photos, { id, alt: "" }] }));
      }
      if (files.length > remaining) setUploadError(`You can add up to ${MAX_PHOTOS} photos.`);
    } catch (err) {
      setUploadError(err instanceof SiteApiError ? err.message : "That photo couldn't be uploaded.");
    } finally {
      onUploadingChange(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const setService = (i: number, patch: Partial<FormState["services"][number]>) =>
    set("services", form.services.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <div className="flex flex-col gap-5">
      <Notice tone="ok" title="We only use what you tell us here">
        Your page is built from these details. We won’t invent services, prices, awards, reviews, or years in business. Anything you leave blank simply won’t appear.
      </Notice>

      <Card>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-lg font-semibold tracking-tight">About the business</legend>
          <TextField label="Business name" value={form.businessName} onChange={(e) => set("businessName", e.target.value)} error={errors.businessName} disabled={disabled} autoComplete="organization" required />
          <Field label="What kind of business is it?" hint="This picks the page layout and wording rules." error={errors.category}>
            {({ id, describedBy }) => (
              <select id={id} aria-describedby={describedBy} className={inputClass} value={form.category} disabled={disabled} onChange={(e) => set("category", e.target.value as FormState["category"])}>
                {CATEGORY_CHOICES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <TextField label="A short line in your own words" optional maxLength={100} value={form.tagline} onChange={(e) => set("tagline", e.target.value)} error={errors.tagline} disabled={disabled} hint="Shown exactly as you write it." />
          <TextAreaField label="Tell customers about your business" optional rows={4} maxLength={900} value={form.about} onChange={(e) => set("about", e.target.value)} error={errors.about} disabled={disabled} hint="Plain facts work best. We may tighten the wording but won’t add to it." />
          <TextField label="Year you opened" optional inputMode="numeric" maxLength={4} className="max-w-48" value={form.established} onChange={(e) => set("established", e.target.value.replace(/\D/g, ""))} error={errors.established} disabled={disabled} hint="Only shown if you fill it in." />
        </fieldset>
      </Card>

      <Card>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-lg font-semibold tracking-tight">Contact and location</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Phone" optional type="tel" autoComplete="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} error={errors.phone} disabled={disabled} />
            <TextField label="Email shown on the page" optional type="email" autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} error={errors.email} disabled={disabled} />
          </div>
          <TextField label="Street address" optional autoComplete="address-line1" value={form.street} onChange={(e) => set("street", e.target.value)} error={errors["address.street"]} disabled={disabled} />
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <TextField label="Town" optional autoComplete="address-level2" value={form.town} onChange={(e) => set("town", e.target.value)} error={errors["address.town"]} disabled={disabled} />
            <TextField label="ZIP code" optional inputMode="numeric" maxLength={5} autoComplete="postal-code" value={form.zip} onChange={(e) => set("zip", e.target.value.replace(/\D/g, ""))} error={errors["address.zip"]} disabled={disabled} />
          </div>
        </fieldset>
      </Card>

      <Card>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-lg font-semibold tracking-tight">Opening hours</legend>
          <p className="text-[13px] text-muted">Days you leave as “don’t show” are left off the page, not marked closed.</p>
          {DAYS.map((d: Day) => {
            const row = form.hours[d];
            const setRow = (patch: Partial<typeof row>) => set("hours", { ...form.hours, [d]: { ...row, ...patch } });
            return (
              <div key={d} className="flex flex-wrap items-center gap-2 sm:gap-3">
                <span className="w-24 text-[15px] font-medium">{DAY_LABELS[d]}</span>
                <label className="sr-only" htmlFor={`mode-${d}`}>
                  {DAY_LABELS[d]} status
                </label>
                <select id={`mode-${d}`} className={cn(inputBase, "pr-8 pl-3.5")} value={row.mode} disabled={disabled} onChange={(e) => setRow({ mode: e.target.value as typeof row.mode })}>
                  <option value="unset">Don’t show</option>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
                {row.mode === "open" && (
                  <>
                    <label className="sr-only" htmlFor={`open-${d}`}>
                      {DAY_LABELS[d]} opens
                    </label>
                    <input id={`open-${d}`} type="time" className={timeInput} value={row.open} disabled={disabled} onChange={(e) => setRow({ open: e.target.value })} />
                    <span aria-hidden="true">to</span>
                    <label className="sr-only" htmlFor={`close-${d}`}>
                      {DAY_LABELS[d]} closes
                    </label>
                    <input id={`close-${d}`} type="time" className={timeInput} value={row.close} disabled={disabled} onChange={(e) => setRow({ close: e.target.value })} />
                  </>
                )}
                {errors[`hours.${DAYS.indexOf(d)}`] && <span className="text-[13px] text-danger">{errors[`hours.${DAYS.indexOf(d)}`]}</span>}
              </div>
            );
          })}
        </fieldset>
      </Card>

      <Card>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-lg font-semibold tracking-tight">What you offer</legend>
          <p className="text-[13px] text-muted">
            List menu items, services or products. Prices appear exactly as you type them (for example “$25” or “from $40”). A description is optional; without one, we show just the name.
          </p>
          {form.services.length === 0 && <p className="rounded-xl bg-surface-2 p-3 text-[14px] text-muted">Nothing added yet. You can skip this and add items later.</p>}
          <ul className="flex flex-col gap-3">
            {form.services.map((s, i) => (
              <li key={i} className="rounded-2xl border border-line bg-surface-2/50 p-3.5">
                <div className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                  <TextField label={`Item ${i + 1} name`} value={s.name} maxLength={80} onChange={(e) => setService(i, { name: e.target.value })} error={errors[`services.${i}.name`]} disabled={disabled} />
                  <TextField label="Price" optional value={s.price} maxLength={24} placeholder="$0.00" onChange={(e) => setService(i, { price: e.target.value })} error={errors[`services.${i}.price`]} disabled={disabled} />
                  <button type="button" onClick={() => set("services", form.services.filter((_, j) => j !== i))} disabled={disabled} className={cn(secondaryButton, "h-11 px-3.5")} aria-label={`Remove item ${i + 1}`}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    <span className="sm:sr-only">Remove</span>
                  </button>
                </div>
                <TextField className="mt-3" label="Description" optional value={s.description} maxLength={240} onChange={(e) => setService(i, { description: e.target.value })} error={errors[`services.${i}.description`]} disabled={disabled} />
              </li>
            ))}
          </ul>
          <div>
            <button type="button" className={secondaryButton} disabled={disabled || form.services.length >= MAX_SERVICES} onClick={() => set("services", [...form.services, { name: "", price: "", description: "" }])}>
              <Plus className="size-4" aria-hidden="true" />
              Add an item
            </button>
          </div>
        </fieldset>
      </Card>

      <Card>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-lg font-semibold tracking-tight">Photos</legend>
          <p className="text-[13px] text-muted">Up to {MAX_PHOTOS} photos. JPEG, PNG or WebP, up to 2 MB each. Please describe each one so people using screen readers can follow along.</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {form.photos.map((p, i) => (
              <li key={p.id} className="flex gap-3 rounded-2xl border border-line p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads served by our own route */}
                <img src={`/b/assets/${businessId}/${p.id}`} alt="" className="size-20 shrink-0 rounded-xl bg-surface-2 object-cover" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <TextField label="What’s in this photo?" value={p.alt} maxLength={120} onChange={(event) => {
                    const alt = event.currentTarget.value;
                    onChange((current) => ({
                      ...current,
                      photos: current.photos.map((photo) => photo.id === p.id ? { ...photo, alt } : photo),
                    }));
                  }} error={errors[`photos.${i}.alt`]} disabled={disabled} />
                  <button type="button" onClick={() => onChange((current) => ({
                    ...current,
                    photos: current.photos.filter((photo) => photo.id !== p.id),
                  }))} disabled={disabled} className="self-start text-[13px] font-medium text-danger underline-offset-2 hover:underline">
                    Remove photo
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <input ref={fileRef} id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={disabled || uploading || form.photos.length >= MAX_PHOTOS} onChange={(e) => void addPhotos(e.target.files)} />
            <label htmlFor="photo-input" className={cn(secondaryButton, "cursor-pointer", (disabled || uploading || form.photos.length >= MAX_PHOTOS) && "pointer-events-none opacity-50")}>
              {uploading ? <Spinner /> : <ImagePlus className="size-4" aria-hidden="true" />}
              {uploading ? "Uploading…" : "Add photos"}
            </label>
            {uploadError && (
              <p role="alert" className="text-[13px] font-medium text-danger">
                {uploadError}
              </p>
            )}
          </div>
        </fieldset>
      </Card>

      <Card>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-lg font-semibold tracking-tight">Links and color</legend>
          <TextField label="Menu, ordering or booking link" optional type="url" inputMode="url" placeholder="https://" value={form.actionUrl} onChange={(e) => set("actionUrl", e.target.value)} error={errors.actionUrl} disabled={disabled} hint="Becomes the main button on your page." />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Facebook page" optional type="url" inputMode="url" placeholder="https://" value={form.facebookUrl} onChange={(e) => set("facebookUrl", e.target.value)} error={errors.facebookUrl} disabled={disabled} />
            <TextField label="Instagram page" optional type="url" inputMode="url" placeholder="https://" value={form.instagramUrl} onChange={(e) => set("instagramUrl", e.target.value)} error={errors.instagramUrl} disabled={disabled} />
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <Field label="Brand color" optional hint="We’ll darken it if it’s too light to read." error={errors.accentColor}>
              {({ id, describedBy }) => (
                <div className="flex items-center gap-3">
                  <input id={id} aria-describedby={describedBy} type="color" value={form.accentColor || "#0a7a5a"} disabled={disabled} onChange={(e) => set("accentColor", e.target.value)} className="h-11 w-16 cursor-pointer rounded-xl border border-line bg-surface p-1" />
                  {form.accentColor && (
                    <button type="button" className="text-[13px] font-medium text-accent underline-offset-2 hover:underline" onClick={() => set("accentColor", "")}>
                      Use the default
                    </button>
                  )}
                </div>
              )}
            </Field>
          </div>
        </fieldset>
      </Card>
    </div>
  );
}
