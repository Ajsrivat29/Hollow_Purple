"use client";

import { useEffect, useId, useRef, useState } from "react";

import { accountApi, describeError } from "@/components/account/api";
import { CodeInput, emptyDigits } from "@/components/account/CodeInput";
import { SiteApiError } from "@/components/builder/api";
import { Card, Notice, primaryButton, secondaryButton } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { CODE_LENGTH, CODE_SENT_MESSAGE, type AccountView, type RequestCodeResponse } from "@/lib/account/api";

interface Props {
  email: string;
  /** When "Resend code" unlocks, in milliseconds since the epoch. */
  resendAt: number;
  /** Filled in only by test setups that echo codes. */
  devCode: string | undefined;
  onResent: (response: RequestCodeResponse) => void;
  onVerified: (account: AccountView) => void;
  onChangeEmail: () => void;
}

const toDigits = (code: string | undefined) => (code?.length === CODE_LENGTH ? code.split("") : emptyDigits());

/** Screen 2, "Enter your code". */
export function CodeStep({ email, resendAt, devCode, onResent, onVerified, onChangeEmail }: Props) {
  const [digits, setDigits] = useState(() => toDigits(devCode));
  const [busy, setBusy] = useState<"verify" | "resend" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /** Bumped to send the cursor back to the first box. */
  const [restart, setRestart] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  const ids = useId();
  const helpId = `${ids}-help`;
  const errorId = `${ids}-error`;

  const waiting = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const code = digits.join("");

  // An effect, so it runs after the boxes have been re-enabled.
  useEffect(() => {
    first.current?.focus();
  }, [restart]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const retype = (next = emptyDigits()) => {
    setDigits(next);
    setRestart((n) => n + 1);
  };

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setError("Enter all 6 digits.");
      first.current?.focus();
      return;
    }
    setBusy("verify");
    setError(null);
    setResent(false);
    try {
      onVerified((await accountApi.verifyCode(email, code)).account);
    } catch (err) {
      setError(describeError(err));
      setBusy(null);
      if (err instanceof SiteApiError && err.code.startsWith("CODE_")) retype();
    }
  }

  async function resend() {
    setBusy("resend");
    setError(null);
    setResent(false);
    try {
      const response = await accountApi.requestCode(email);
      setNow(Date.now());
      onResent(response);
      setResent(true);
      setBusy(null);
      retype(toDigits(response.devCode));
    } catch (err) {
      setError(describeError(err));
      setBusy(null);
    }
  }

  return (
    <Card>
      <form onSubmit={verify} noValidate className="flex flex-col gap-4">
        <div id={helpId} className="text-[15px] leading-relaxed">
          <p>{CODE_SENT_MESSAGE} It expires in 10 minutes.</p>
          <p className="mt-1 break-all text-muted">
            Email: <strong className="font-semibold text-fg">{email}</strong>
          </p>
          {process.env.NODE_ENV === "development" && (
            <p className="mt-1 text-[13px] text-muted">Local development without an email provider: the code is printed in the server terminal.</p>
          )}
        </div>
        <CodeInput
          digits={digits}
          onChange={(next) => {
            setDigits(next);
            setError(null);
          }}
          invalid={Boolean(error)}
          disabled={busy === "verify"}
          describedBy={error ? `${errorId} ${helpId}` : helpId}
          firstRef={first}
        />
        <div aria-live="assertive">
          {error && (
            <p id={errorId} className="text-[14px] font-medium text-danger">
              {error}
            </p>
          )}
        </div>
        <button type="submit" className={cn(primaryButton, "w-full sm:w-auto sm:self-start")} disabled={busy !== null}>
          {busy === "verify" && <Spinner />}
          {busy === "verify" ? "Checking…" : "Verify code"}
        </button>
      </form>

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-4">
        <button type="button" className={cn(secondaryButton, "h-10 tabular-nums")} onClick={() => void resend()} disabled={busy !== null || waiting > 0}>
          {busy === "resend" && <Spinner />}
          {waiting > 0 ? `Resend code in ${waiting}s` : "Resend code"}
        </button>
        <button type="button" className="h-10 rounded-full px-1 text-[14px] font-medium underline decoration-line-strong underline-offset-2" onClick={onChangeEmail}>
          Use a different email
        </button>
      </div>
      <div aria-live="polite">{resent && <Notice tone="info">{CODE_SENT_MESSAGE} Only the newest code works.</Notice>}</div>
    </Card>
  );
}
