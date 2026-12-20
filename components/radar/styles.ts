import { cn } from "@/components/ui";

/**
 * Buttons a thumb can hit, narrow enough for three to share a row on a phone.
 * Written out here because `cn` only joins classes: overriding another
 * button's padding or height with it doesn't reliably work.
 */
const action =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-3 text-[14px] whitespace-nowrap sm:px-4 [&>svg]:shrink-0 " +
  "transition-[background-color,border-color,transform,opacity] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
export const mainButton = cn(action, "bg-accent font-semibold text-accent-fg hover:bg-accent-hover");
export const plainButton = cn(action, "border border-line bg-surface font-medium text-fg hover:border-line-strong hover:bg-surface-2");
export const quietButton =
  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-[13px] font-medium text-muted hover:text-fg disabled:opacity-50 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
/** Three across on a phone, their own width from there up. */
export const buttonRow = "flex flex-wrap gap-2 [&>*]:grow sm:[&>*]:grow-0";
