"use client";

import { MailCheck } from "lucide-react";
import { useState } from "react";

import { SiteApiError, sitesApi, waitText } from "@/components/builder/api";
import { Card, Notice, primaryButton, secondaryButton, TextField } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";

interface Props {
  businessId: string;
  businessName: string;
  onVerified: () => void;
}

/** Proves the visitor controls an email address before they can edit or publish anything. */
export function VerifyStep({ businessId, businessName, onVerified }: Props) {
  const [contact, setContact] = useState("");
  const [code, setCode] = useState("");
  const [masked, setMasked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const describe = (err: unknown) =>
    err instanceof SiteApiError ? `${err.message} ${err.status === 429 ? waitText(err.retryAfter) : ""}`.trim() : "Something went wrong. Please try again.";

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await sitesApi.requestCode(businessId, contact.trim());
      setMasked(res.masked);
      setCode(res.devCode ?? "");
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await sitesApi.confirmCode(businessId, contact.trim(), code.trim());
      onVerified();
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-xl">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
          <MailCheck className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight">Verify your email for {businessName}</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-muted">
            We’ll email you a 6-digit code to access the website builder. Continue if you’re authorized to manage this business’s website.
          </p>
        </div>
      </div>

      {!masked ? (
        <form onSubmit={send} className="mt-5 flex flex-col gap-4">
          <TextField label="Your email address" type="email" autoComplete="email" required value={contact} onChange={(e) => setContact(e.target.value)} hint="Use this same email whenever you return to manage the site." disabled={busy} />
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <button type="submit" className={primaryButton} disabled={busy || contact.trim().length < 5}>
              {busy && <Spinner />}
              Send my code
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={confirm} className="mt-5 flex flex-col gap-4">
          <Notice tone="info">
            We sent a code to <strong className="font-semibold">{masked}</strong>. It expires in 10 minutes.
            {process.env.NODE_ENV === "development" && (
              <span className="mt-1 block text-muted">Local development: the code is printed in the terminal where the dev server runs.</span>
            )}
          </Notice>
          <TextField label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required disabled={busy} className="max-w-48" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={primaryButton} disabled={busy || code.length !== 6}>
              {busy && <Spinner />}
              Confirm
            </button>
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => {
                setMasked(null);
                setCode("");
                setError(null);
              }}
            >
              Use a different email
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
