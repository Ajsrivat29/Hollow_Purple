"use client";

import { useEffect, useId, useRef, useState } from "react";

import { accountApi, describeError, signedOut } from "@/components/account/api";
import { CodeInput, emptyDigits } from "@/components/account/CodeInput";
import { SiteApiError } from "@/components/builder/api";
import { Notice, primaryButton, secondaryButton, TextField } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { changeEmailSchema, CODE_LENGTH, type AccountView } from "@/lib/account/api";

interface Props {
  onChanged: (account: AccountView) => void;
  onSignOut: () => void;
  onSignedOut: () => void;
}

const action = "h-10 text-[14px]";
const toDigits = (code: string | undefined) => (code?.length === CODE_LENGTH ? code.split("") : emptyDigits());

/** Moves the account to another email: type it, then prove it with a code sent there. */
export function ChangeEmail({ onChanged, onSignOut, onSignedOut }: Props) {
  const [step, setStep] = useState<"closed" | "email" | "code">("closed");
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState(emptyDigits);
  const [error, setError] = useState<string | null>(null);
  /** Set when the sign-in is too old for this. */
  const [reauth, setReauth] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const emailBox = useRef<HTMLDivElement>(null);
  const firstDigit = useRef<HTMLInputElement>(null);
  const ids = useId();
  const helpId = `${ids}-help`;
  const errorId = `${ids}-error`;

  useEffect(() => {
    if (busy) return;
    if (step === "email") emailBox.current?.querySelector("input")?.focus();
    if (step === "code") firstDigit.current?.focus();
  }, [step, busy]);

  function close() {
    setStep("closed");
    setError(null);
    setReauth(false);
    setDigits(emptyDigits());
  }

  function fail(err: unknown) {
    if (signedOut(err)) return onSignedOut();
    if (err instanceof SiteApiError && err.code === "REAUTH_REQUIRED") setReauth(true);
    setError(describeError(err));
    if (err instanceof SiteApiError && err.code.startsWith("CODE_")) setDigits(emptyDigits());
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const parsed = changeEmailSchema.safeParse({ email });
    if (!parsed.success) return setError("Enter a valid email address.");
    setBusy(true);
    setError(null);
    try {
      const sent = await accountApi.requestEmailChange(parsed.data.email);
      setEmail(parsed.data.email);
      setDigits(toDigits(sent.devCode));
      setStep("code");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    const code = digits.join("");
    if (code.length !== CODE_LENGTH) return setError("Enter all 6 digits.");
    setBusy(true);
    setError(null);
    try {
      onChanged((await accountApi.confirmEmailChange(email, code)).account);
      close();
      setEmail("");
      setDone(true);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  if (step === "closed") {
    return (
      <div className="flex flex-col gap-2">
        {done && (
          <p role="status" className="text-[14px] font-medium">
            Your owner email is changed. The old one can no longer sign in.
          </p>
        )}
        <div>
          <button
            type="button"
            className="text-[14px] font-medium text-accent underline-offset-2 hover:underline"
            onClick={() => {
              setDone(false);
              setStep("email");
            }}
          >
            Change owner email
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
      {reauth ? (
        <>
          <Notice tone="warn">{error}</Notice>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={cn(primaryButton, action)} onClick={onSignOut}>
              Sign out now
            </button>
            <button type="button" className={cn(secondaryButton, action)} onClick={close}>
              Cancel
            </button>
          </div>
        </>
      ) : step === "email" ? (
        <form onSubmit={send} noValidate className="flex flex-col gap-3" aria-label="Change owner email">
          <div ref={emailBox}>
            <TextField
              label="New owner email"
              type="email"
              autoComplete="email"
              maxLength={120}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={error ?? undefined}
              hint="We’ll send a code there. All your businesses move to it."
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={cn(primaryButton, action)} disabled={busy}>
              {busy && <Spinner />}
              Send code to new email
            </button>
            <button type="button" className={cn(secondaryButton, action)} onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={confirm} noValidate className="flex flex-col gap-3" aria-label="Confirm new email">
          <p id={helpId} className="text-[14px] text-muted">
            Enter the code sent to <strong className="font-semibold break-all text-fg">{email}</strong>.
          </p>
          <CodeInput digits={digits} onChange={setDigits} firstRef={firstDigit} describedBy={error ? `${helpId} ${errorId}` : helpId} invalid={Boolean(error)} disabled={busy} />
          {error && (
            <p id={errorId} role="alert" className="text-[14px] font-medium text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={cn(primaryButton, action)} disabled={busy}>
              {busy && <Spinner />}
              Confirm new email
            </button>
            <button type="button" className={cn(secondaryButton, action)} onClick={() => setStep("email")} disabled={busy}>
              Use a different address
            </button>
            <button type="button" className={cn(secondaryButton, action)} onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
