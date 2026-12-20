"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { accountApi, describeError } from "@/components/account/api";
import { Card, inputClass, Field, primaryButton } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { requestCodeSchema, type RequestCodeResponse } from "@/lib/account/api";

interface Props {
  initialEmail: string;
  /** Put the cursor in the field, when the person came here on purpose. */
  focusInput: boolean;
  onSent: (email: string, response: RequestCodeResponse) => void;
}

/** Screen 1, "Continue with email": signs in, or signs up a new address. */
export function EmailStep({ initialEmail, focusInput, onSent }: Props) {
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusInput) input.current?.focus();
  }, [focusInput]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const parsed = requestCodeSchema.safeParse({ email });
    if (!parsed.success) {
      setError(email.trim() ? "Enter a valid email address, like name@example.com." : "Enter your email.");
      input.current?.focus();
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      onSent(parsed.data.email, await accountApi.requestCode(parsed.data.email));
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
      input.current?.focus();
    }
  }

  return (
    <Card>
      <form onSubmit={send} noValidate className="flex flex-col gap-4">
        <Field label="Email" hint="New here? This makes your account. Business owners: use the address you claimed with." error={error}>
          {({ id, describedBy, invalid }) => (
            <input
              ref={input}
              id={id}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={120}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <button type="submit" className={cn(primaryButton, "w-full sm:w-auto sm:self-start")} disabled={busy}>
          {busy && <Spinner />}
          {busy ? "Sending…" : "Send code"}
        </button>
      </form>
      <p className="mt-5 border-t border-line pt-4 text-[14px] leading-relaxed text-muted">
        Own a business that isn’t registered yet?{" "}
        <Link href="/" className="font-medium text-fg underline decoration-line-strong underline-offset-2">
          Find your business in the directory
        </Link>{" "}
        and choose “Get a free website” to confirm your email.
      </p>
    </Card>
  );
}
