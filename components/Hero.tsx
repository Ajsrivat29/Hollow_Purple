import { ArrowUpRight, MapPin } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";

const EXAMPLES = [
  { label: "Millburn pizza", query: "pizza in Millburn" },
  { label: "Maplewood cafés", query: "cafes in Maplewood" },
  { label: "Livingston shops", query: "shops in Livingston" },
];

interface HeroProps {
  search: ReactNode;
  summary?: ReactNode;
  onExample?: (q: string) => void;
}

export function Hero({ search, summary, onExample }: HeroProps) {
  return (
    <section className="local-hero" aria-labelledby="hero-title">
      <div className="mx-auto grid max-w-[1440px] items-center gap-5 px-4 pt-8 pb-7 sm:px-6 md:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] md:gap-8 md:py-10 lg:gap-12 lg:px-8">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.15em] text-clay uppercase">
            <MapPin className="size-4" aria-hidden="true" />
            Essex County, New Jersey
          </p>
          <h1 id="hero-title" className="mt-3 font-display text-[clamp(2.55rem,5.35vw,5.5rem)] leading-[0.98] font-bold tracking-[-0.045em] text-fg">
            Find your next <em className="block font-semibold text-clay">local favorite.</em>
          </h1>
          <p className="mt-4 max-w-[47ch] text-[15px] leading-relaxed text-muted sm:text-base">
            Explore independent cafés, shops and services. Check hours and local offers before you head out.
          </p>
          <div className="mt-5 w-full max-w-[35rem] lg:mt-6">
            {search}
            {summary && <div className="mt-2 empty:hidden">{summary}</div>}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5 sm:gap-2" role="group" aria-label="Suggested searches">
            {EXAMPLES.map(({ label, query }) => (
              <button
                key={query}
                type="button"
                disabled={!onExample}
                onClick={onExample ? () => onExample(query) : undefined}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-line px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:border-line-strong hover:bg-surface sm:px-3 sm:text-xs"
              >
                {label}<ArrowUpRight className="size-3 text-clay" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        <div className="local-postcard" aria-hidden="true">
          <div className="local-postcard-frame">
            <div className="relative h-full overflow-hidden rounded-sm bg-surface-2">
              <Image
                src="/essex-main-street.webp"
                alt=""
                fill
                loading="eager"
                fetchPriority="high"
                sizes="(min-width: 1440px) 600px, (min-width: 768px) 42vw, 92vw"
                className="object-cover object-[50%_55%]"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
