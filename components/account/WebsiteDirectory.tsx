"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { describeError } from "@/components/account/api";
import { call } from "@/components/builder/api";
import { Card, inputBase, inputClass, Notice, secondaryButton } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { TOWNS } from "@/config/towns";
import type { TownId } from "@/lib/types";
import type { BusinessSite, WebsiteList } from "@/lib/websites";

const load = (q: string, town: TownId, offset: number, signal?: AbortSignal) =>
  call<WebsiteList>(`/api/websites?${new URLSearchParams({ q, town, offset: String(offset) })}`, signal ? { signal } : {});

type Loaded = { key: string; list: WebsiteList } | null;

/** Every local business website, searchable. */
export function WebsiteDirectory() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [town, setTown] = useState<TownId>("essex");
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);

  // Search shortly after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const key = `${town}|${q}|${attempt}`;
  useEffect(() => {
    const ctrl = new AbortController();
    load(q, town, 0, ctrl.signal).then(
      (list) => setLoaded({ key, list }),
      (err: Error) => {
        if (!ctrl.signal.aborted) setFailure({ key, message: describeError(err) });
      },
    );
    return () => ctrl.abort();
  }, [q, town, key]);

  async function more(current: Loaded) {
    if (!current || current.list.nextOffset === null) return;
    setAdding(true);
    try {
      const next = await load(q, town, current.list.nextOffset);
      setLoaded((now) => (now?.key === current.key ? { key: now.key, list: { ...next, sites: [...now.list.sites, ...next.sites] } } : now));
    } catch (err) {
      setFailure({ key: current.key, message: describeError(err) });
    } finally {
      setAdding(false);
    }
  }

  const error = failure?.key === key ? failure.message : null;
  const searching = loaded?.key !== key && !error;
  const list = loaded?.list;

  return (
    <Card>
      <section aria-labelledby="websites-title" className="flex flex-col gap-4">
        <h2 id="websites-title" className="text-xl font-semibold tracking-tight">
          Local business websites
        </h2>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="search"
            aria-label="Search websites"
            placeholder="Search by name or kind"
            className={cn(inputClass, "min-w-0 flex-1")}
            value={text}
            maxLength={80}
            onChange={(e) => setText(e.target.value)}
          />
          <select aria-label="Town" className={cn(inputBase, "h-11 sm:w-52")} value={town} onChange={(e) => setTown(e.target.value as TownId)}>
            {TOWNS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <p role="status" className="text-[13px] text-muted">
          {searching ? "Loading websites…" : list && !error ? `${list.total} ${list.total === 1 ? "website" : "websites"}` : ""}
        </p>

        {error && (
          <div>
            <Notice tone="error">{error}</Notice>
            <button type="button" className={cn(secondaryButton, "mt-3 h-10 text-[14px]")} onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}

        {list && list.total === 0 && !searching && <p className="text-[15px] text-muted">No websites match. Try another word or town.</p>}

        {list && list.sites.length > 0 && (
          <ul className={cn("flex flex-col", searching && "opacity-60")} aria-label="Websites">
            {list.sites.map((site) => (
              <SiteRow key={site.id} site={site} />
            ))}
          </ul>
        )}

        {list && list.nextOffset !== null && !searching && (
          <button type="button" className={cn(secondaryButton, "self-start")} disabled={adding} onClick={() => void more(loaded)}>
            {adding && <Spinner />}
            Show more
          </button>
        )}
      </section>
    </Card>
  );
}

function SiteRow({ site }: { site: BusinessSite }) {
  return (
    <li className="flex items-center justify-between gap-3 border-t border-line py-3">
      <div className="min-w-0">
        <p className="font-semibold break-words">{site.name}</p>
        <p className="text-[13px] text-muted">{[site.type, site.town].filter(Boolean).join(" · ")}</p>
        {site.madeHere && <p className="text-[12px] font-semibold text-accent">Made on Essex Local</p>}
      </div>
      <a
        href={site.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Visit the ${site.name} website`}
        className={cn(secondaryButton, "h-10 shrink-0 text-[14px]")}
      >
        <ExternalLink className="size-4" aria-hidden="true" />
        Visit
      </a>
    </li>
  );
}
