"use client";

import { useRef } from "react";

import { inputBase } from "@/components/builder/fields";
import { cn } from "@/components/ui";
import { CODE_LENGTH } from "@/lib/account/api";

export const emptyDigits = (): string[] => Array.from({ length: CODE_LENGTH }, () => "");

interface Props {
  digits: string[];
  onChange: (digits: string[]) => void;
  invalid: boolean;
  disabled: boolean;
  describedBy: string;
  firstRef: React.RefObject<HTMLInputElement | null>;
}

/**
 * Six boxes that behave like one field: typing moves forward, Backspace moves
 * back, arrows move around, and a pasted or autofilled code fills them all.
 */
export function CodeInput({ digits, onChange, invalid, disabled, describedBy, firstRef }: Props) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => boxes.current[Math.max(0, Math.min(CODE_LENGTH - 1, i))]?.focus();

  /** Writes the digits in `text` from box `start`; a whole code always starts at the first box. */
  function fill(start: number, text: string) {
    const typed = text.replace(/\D/g, "");
    if (!typed) return;
    const from = typed.length >= CODE_LENGTH ? 0 : start;
    const used = typed.slice(0, CODE_LENGTH - from);
    const next = [...digits];
    for (let k = 0; k < used.length; k++) next[from + k] = used[k];
    onChange(next);
    focus(from + used.length);
  }

  function clear(i: number) {
    const next = [...digits];
    next[i] = "";
    onChange(next);
  }

  return (
    <fieldset aria-describedby={describedBy}>
      <legend className="mb-1.5 text-[13px] font-semibold">6-digit code</legend>
      <div className="grid max-w-[22rem] grid-cols-6 gap-2">
        {digits.map((digit, i) => (
          <input
            key={i}
            ref={(el) => {
              boxes.current[i] = el;
              if (i === 0) firstRef.current = el;
            }}
            aria-label={`Digit ${i + 1} of ${CODE_LENGTH}`}
            // On the first box only, so the help isn't read again at every digit.
            aria-describedby={i === 0 ? describedBy : undefined}
            aria-invalid={invalid}
            inputMode="numeric"
            pattern="[0-9]*"
            // Lets phones offer the code from the message; the whole code lands in the first box and is spread out.
            autoComplete={i === 0 ? "one-time-code" : "off"}
            disabled={disabled}
            value={digit}
            className={cn(inputBase, "h-14 w-full min-w-0 px-0 text-center text-2xl font-semibold tabular-nums")}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              let value = e.target.value.replace(/\D/g, "");
              if (!value) return clear(i);
              // Typed beside an existing digit: keep only the new one.
              if (digit && value.length === 2 && value.includes(digit)) value = value.replace(digit, "");
              fill(i, value);
            }}
            onPaste={(e) => {
              e.preventDefault();
              fill(i, e.clipboardData.getData("text"));
            }}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !digit && i > 0) {
                e.preventDefault();
                clear(i - 1);
                focus(i - 1);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                focus(i - 1);
              } else if (e.key === "ArrowRight" || (e.key === digit && digit !== "")) {
                // Retyping the same digit changes nothing, so move on by hand.
                e.preventDefault();
                focus(i + 1);
              }
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}
