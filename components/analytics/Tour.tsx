"use client";

import { useEffect, useRef, useState } from "react";

import { primaryButton } from "@/components/builder/fields";
import { cn } from "@/components/ui";
import { smallButton } from "./parts";

export const TOUR_KEY = "el.analytics.tour";

const STEPS = [
  { title: "Start at the top", text: "The cards show this week’s key numbers. “Today at a glance” answers one question: how is it going?" },
  { title: "Then pick one thing to do", text: "The AI Tools page has up to three ideas under “What to do this week”. Each shows the numbers behind it, and says what its button will do before you press it." },
  { title: "Dig in when you have time", text: "The menu on the left holds busy hours and your website numbers, customer messages and reviews, and your deals. Analytics lets you change the dates or download a file." },
  { title: "Add what’s missing", text: "Anything marked “Not connected” can be filled in under “Your data” on the Settings page. Only you can see your numbers." },
];

const remember = () => {
  try {
    localStorage.setItem(TOUR_KEY, "done");
  } catch {
    /* private browsing: the tour just shows again */
  }
};

function seen(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === "done";
  } catch {
    return true;
  }
}

/** A short first-visit walkthrough in a native dialog, which keeps focus inside and closes on Escape. */
export function Tour() {
  const dialog = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState(0);

  function show() {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    next.current?.focus();
  }

  function open() {
    setStep(0);
    show();
  }

  useEffect(() => {
    if (!seen()) show();
  }, []);

  const last = step === STEPS.length - 1;
  return (
    <>
      <button type="button" className="rounded-md text-[13px] font-medium text-muted underline underline-offset-2 hover:text-fg" onClick={open}>
        Show the tour
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="tour-title"
        onClose={remember}
        className="m-auto w-[min(24rem,calc(100%-2rem))] rounded-[22px] border border-line bg-surface p-5 text-fg shadow-float backdrop:bg-black/45"
      >
        <div aria-live="polite">
          <p className="text-[13px] text-muted">
            Step {step + 1} of {STEPS.length}
          </p>
          <h2 id="tour-title" className="mt-1 text-xl font-semibold tracking-tight">
            {STEPS[step].title}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed">{STEPS[step].text}</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button type="button" className={cn(smallButton, "border-transparent")} onClick={() => dialog.current?.close()}>
            Skip
          </button>
          <div className="flex gap-2">
            {step > 0 && (
              <button type="button" className={smallButton} onClick={() => setStep(step - 1)}>
                Back
              </button>
            )}
            <button ref={next} type="button" className={cn(primaryButton, "h-9 px-4 text-[13px]")} onClick={() => (last ? dialog.current?.close() : setStep(step + 1))}>
              {last ? "Got it" : "Next"}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
