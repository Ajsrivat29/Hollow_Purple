"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

import { cn } from "@/components/ui";

/** Everything about an input except its width, so rows can size it themselves. */
export const inputBase =
  "h-11 rounded-xl border border-line bg-surface px-3.5 text-base sm:text-[15px] text-fg outline-none transition-colors " +
  "placeholder:text-muted hover:border-line-strong focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent " +
  "disabled:opacity-60 aria-[invalid=true]:border-danger";

export const inputClass = `${inputBase} w-full`;

export const textareaClass = cn(inputClass, "h-auto min-h-24 resize-y py-2.5 leading-relaxed");

interface FieldShellProps {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  optional?: boolean;
  className?: string;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

/** A label, the control, a hint and an error, wired together for screen readers. */
export function Field({ label, hint, error, optional, className, children }: FieldShellProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-[13px] font-semibold text-fg">
        {label}
        {optional && <span className="ml-1.5 font-normal text-muted">optional</span>}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && (
        <p id={hintId} className="text-[13px] leading-snug text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = { label: string; hint?: ReactNode; error?: string | undefined; optional?: boolean; className?: string } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "className"
>;

export function TextField({ label, hint, error, optional, className, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {({ id, describedBy, invalid }) => (
        <input id={id} aria-describedby={describedBy} aria-invalid={invalid} className={inputClass} {...input} />
      )}
    </Field>
  );
}

type AreaProps = { label: string; hint?: ReactNode; error?: string | undefined; optional?: boolean; className?: string } & Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "className"
>;

export function TextAreaField({ label, hint, error, optional, className, ...area }: AreaProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {({ id, describedBy, invalid }) => (
        <textarea id={id} aria-describedby={describedBy} aria-invalid={invalid} className={textareaClass} {...area} />
      )}
    </Field>
  );
}

export const primaryButton =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-accent-fg transition-[background-color,transform,opacity] " +
  "hover:bg-accent-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const secondaryButton =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-[15px] font-medium text-fg transition-[background-color,border-color,transform,opacity] " +
  "hover:border-line-strong hover:bg-surface-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const dangerButton =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full border border-danger/40 bg-surface px-5 text-[15px] font-medium text-danger transition-colors " +
  "hover:bg-danger/10 active:scale-[0.98] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger";

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("rounded-[22px] border border-line bg-surface p-5 shadow-soft sm:p-6", className)}>{children}</section>;
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "error" | "warn" | "ok"; title?: string; children: ReactNode }) {
  const styles = {
    info: "border-line bg-surface-2",
    ok: "border-accent/30 bg-accent-soft",
    warn: "border-line-strong bg-surface-2",
    error: "border-danger/40 bg-danger/5",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-2xl border p-4 text-[14px] leading-relaxed", styles)}>
      {title && <p className={cn("mb-1 font-semibold", tone === "error" && "text-danger")}>{title}</p>}
      {children}
    </div>
  );
}
