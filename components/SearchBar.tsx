"use client";

import { Search, X } from "lucide-react";
import { forwardRef, useId } from "react";

import { cn, Spinner } from "@/components/ui";

interface SearchBarProps {
  value: string;
  onChange?: (value: string) => void;
  onSubmit?: () => void;
  loading?: boolean;
  size?: "hero" | "compact";
  placeholder?: string;
  className?: string;
}

/** Frosted search field. Without onChange it renders read-only (used as a loading shell). */
export const SearchBar = forwardRef<HTMLInputElement, SearchBarProps>(function SearchBar(
  {
    value,
    onChange,
    onSubmit,
    loading = false,
    size = "hero",
    placeholder = "Search businesses or towns",
    className,
  },
  ref,
) {
  const id = useId();
  const hero = size === "hero";

  return (
    <form
      role="search"
      aria-label={hero ? "Search local businesses" : "Search from the header"}
      className={cn("group relative w-full", className)}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Search businesses, e.g. pizza in Millburn open now
      </label>
      <div
        className={cn(
          "flex items-center border transition-[box-shadow,border-color] duration-300",
          "focus-within:border-accent/60 focus-within:shadow-lift focus-within:ring-4 focus-within:ring-accent/10",
          hero ? "h-14 rounded-xl border-line-strong bg-surface px-3 shadow-soft sm:h-[60px]" : "h-9 rounded-full border-line bg-surface-2 pr-1.5 pl-3.5",
        )}
      >
        {loading ? (
          <Spinner className={cn("shrink-0 text-muted", hero ? "size-5" : "size-4")} />
        ) : (
          <Search className={cn("shrink-0", hero ? "size-5 text-clay" : "size-4 text-muted")} aria-hidden="true" />
        )}
        <input
          ref={ref}
          id={id}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          value={value}
          readOnly={!onChange}
          onChange={(e) => onChange?.(e.target.value)}
          placeholder={placeholder}
          className={cn(
            "min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden",
            hero ? "px-2.5 text-base sm:px-3.5" : "px-2.5 text-base sm:text-sm",
          )}
        />
        {value && onChange && (
          <button
            type="button"
            onClick={(event) => {
              event.currentTarget.form?.querySelector("input")?.focus();
              onChange("");
            }}
            aria-label="Clear search"
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg",
              hero ? "size-9" : "size-7",
            )}
          >
            <X className={hero ? "size-4.5" : "size-4"} aria-hidden="true" />
          </button>
        )}
        {hero && (
          <button
            type="submit"
            disabled={!onSubmit}
            className="ml-1 flex h-9 shrink-0 items-center rounded-lg bg-clay px-3 text-sm font-semibold text-on-clay transition-colors hover:bg-clay-hover active:scale-[0.98] sm:h-10 sm:px-4"
          >
            Search
          </button>
        )}
      </div>
    </form>
  );
});
