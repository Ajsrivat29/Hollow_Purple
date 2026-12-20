import {
  ChevronDown,
  Coffee,
  Hospital,
  LayoutGrid,
  Pill,
  Scissors,
  ShoppingBag,
  ShoppingBasket,
  Star,
  Stethoscope,
  Store,
  Utensils,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

import type { CategoryId } from "@/lib/types";

export const cn = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");

export const CATEGORY_ICONS: Record<CategoryId, LucideIcon> = {
  all: LayoutGrid,
  pharmacies: Pill,
  hospitals: Hospital,
  doctors: Stethoscope,
  restaurants: Utensils,
  cafes: Coffee,
  groceries: ShoppingBasket,
  salons: Scissors,
  retail: ShoppingBag,
  services: Wrench,
};

export function CategoryIcon({ category, className }: { category: CategoryId | null; className?: string }) {
  const Icon = category ? CATEGORY_ICONS[category] : Store;
  return <Icon className={className} aria-hidden="true" strokeWidth={1.75} />;
}

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  icon?: ReactNode;
}

/** Toggle pill with a high-contrast selected state. */
export function Chip({ active = false, icon, children, className, ...rest }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap",
        "transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out active:scale-[0.97]",
        active
          ? "border-transparent bg-accent text-accent-fg shadow-soft"
          : "border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2",
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

interface SelectPillProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  icon?: ReactNode;
  highlighted?: boolean;
}

/** Native <select> (fully accessible) styled as a pill. */
export function SelectPill({ label, icon, highlighted, className, children, ...rest }: SelectPillProps) {
  return (
    <label
      className={cn(
        "relative inline-flex h-9 shrink-0 items-center rounded-full border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent text-[13px] font-medium transition-colors duration-200",
        highlighted ? "border-accent/30 bg-accent-soft text-accent" : "border-line bg-surface text-fg hover:border-line-strong",
        className,
      )}
    >
      <span className="sr-only">{label}</span>
      {icon && <span className="pointer-events-none absolute left-3 flex" aria-hidden="true">{icon}</span>}
      <select
        className={cn(
          "h-full cursor-pointer appearance-none rounded-full bg-transparent pr-8 outline-none",
          icon ? "pl-8" : "pl-3.5",
        )}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 size-3.5 opacity-60" aria-hidden="true" />
    </label>
  );
}

/** Five stars with fractional fill. Decorative; pair with a text rating. */
export function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
  const row = (filled: boolean) => (
    <span className="flex gap-px">
      {Array.from({ length: 5 }, (_, i) => (
        <Star
          key={i}
          width={size}
          height={size}
          strokeWidth={0}
          className={cn("shrink-0", filled ? "fill-fg" : "fill-surface-3")}
          aria-hidden="true"
        />
      ))}
    </span>
  );
  return (
    <span className="relative inline-flex shrink-0" aria-hidden="true">
      {row(false)}
      <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${pct}%` }}>
        {row(true)}
      </span>
    </span>
  );
}

/** "Google Maps" text attribution, styled per Places API policies. */
export function GoogleMapsAttribution({ prefix = "Listings from" }: { prefix?: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted">
      {prefix}
      <span className="gm-attribution" translate="no" aria-label="Google Maps">
        Google Maps
      </span>
    </p>
  );
}

/** Credit required by OpenStreetMap's licence wherever its data is shown. */
export function OsmAttribution({ prefix = "Listings from" }: { prefix?: string }) {
  return (
    <p className="text-xs text-muted">
      {prefix}{" "}
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
        className="underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg"
      >
        © OpenStreetMap contributors
      </a>
    </p>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cn("inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent", className)}
      aria-hidden="true"
    />
  );
}
