"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/components/ui";
import { useBodyScrollLock } from "@/hooks/useBodyScrollLock";
import { useMediaQuery } from "@/hooks/useMediaQuery";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
const EXIT_MS = 320;

interface Props {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
}

/**
 * Accessible modal panel: slides in from the right on desktop, up from the
 * bottom on mobile. Traps focus, closes on Esc / backdrop, restores focus.
 */
export function Sheet({ open, onClose, labelledBy, children }: Props) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useBodyScrollLock(mounted);

  // Mount immediately when opened; start the exit animation immediately when closed.
  if (open && !mounted) setMounted(true);
  if (!open && shown) setShown(false);

  // Animate in on the frame after mounting; unmount once the exit animation ends.
  useEffect(() => {
    if (open) {
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    if (!mounted) return;
    const t = setTimeout(() => setMounted(false), reducedMotion ? 0 : EXIT_MS);
    return () => clearTimeout(t);
  }, [open, mounted, reducedMotion]);

  useEffect(() => {
    const element = dialog.current;
    if (!mounted || !element) return;
    const trigger = document.activeElement;
    element.showModal();
    panel.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [mounted]);

  if (!mounted) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.getClientRects().length > 0 && !el.matches(":disabled"),
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={labelledBy}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 text-fg backdrop:bg-transparent"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className={cn(
          "absolute inset-0 bg-black/30 backdrop-blur-[2px] transition-opacity duration-300 dark:bg-black/50",
          shown ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        ref={panel}
        className={cn(
          "absolute flex flex-col overflow-hidden bg-surface shadow-float transition-transform duration-300 ease-out-soft",
          // Mobile: bottom sheet.
          "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-[28px]",
          // Desktop: right-side panel.
          "sm:inset-y-3 sm:right-3 sm:left-auto sm:max-h-none sm:w-[460px] sm:rounded-[28px]",
          shown ? "translate-y-0 sm:translate-x-0" : "translate-y-full sm:translate-x-[calc(100%+1rem)] sm:translate-y-0",
        )}
      >
        {children}
      </div>
    </dialog>
  );
}
