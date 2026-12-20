"use client";

import { CircleCheck, CircleHelp, CircleX, Hourglass, Plus, type LucideIcon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { primaryButton, TextField } from "@/components/builder/fields";
import { usePaged } from "@/components/dashboard/parts";
import { cn, Spinner } from "@/components/ui";
import type { CitedText, PromotionRow, PromotionsSection, Verdict } from "@/lib/analytics/types";
import { analyticsApi } from "./api";
import { formatMonthDay, formatValue, Panel, smallButton, Summary } from "./parts";

const VERDICTS: Record<Verdict, { label: string; icon: LucideIcon; style: string }> = {
  worked: { label: "Worked", icon: CircleCheck, style: "bg-accent-soft text-fg [&>svg]:text-accent" },
  didnt_work: { label: "Didn’t work", icon: CircleX, style: "border border-danger/40 text-fg [&>svg]:text-danger" },
  too_early: { label: "Too early to say", icon: Hourglass, style: "bg-surface-2 text-fg" },
  unknown: { label: "Not enough information", icon: CircleHelp, style: "bg-surface-2 text-fg" },
};

interface Changes {
  onDataChanged: () => void;
  onSignedOut: () => void;
}

function LogRedemption({ row, onDataChanged, onSignedOut }: { row: PromotionRow } & Changes) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState("1");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const times = Number(count);
    const dollars = amount.trim() === "" ? undefined : Number(amount);
    if (!Number.isInteger(times) || times < 1) return setError("Enter how many times it was used.");
    if (dollars !== undefined && !(dollars >= 0)) return setError("Enter the sales amount as a number, like 24.50.");
    setBusy(true);
    setError(null);
    try {
      await analyticsApi.redeem(row.id, times, dollars);
      setSaved(`Saved ${times} ${times === 1 ? "use" : "uses"}.`);
      setOpen(false);
      setCount("1");
      setAmount("");
      onDataChanged();
      requestAnimationFrame(() => opener.current?.focus());
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2">
      {open ? (
        <form onSubmit={submit} noValidate aria-label={`Log uses of ${row.title}`} className="rounded-2xl bg-surface-2 p-3">
          <div className="grid grid-cols-2 gap-2">
            <TextField label="Times used" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} autoFocus />
            <TextField label="Sales in $" optional inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="mt-2 text-[13px] font-medium text-danger">
              {error}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button type="submit" className={cn(primaryButton, "h-9 px-4 text-[13px]")} disabled={busy}>
              {busy && <Spinner />}
              Save
            </button>
            <button
              type="button"
              className={smallButton}
              onClick={() => {
                setOpen(false);
                setError(null);
                requestAnimationFrame(() => opener.current?.focus());
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={opener}
          type="button"
          className={smallButton}
          onClick={() => {
            setOpen(true);
            setSaved("");
          }}
          aria-label={`Someone used this: ${row.title}`}
        >
          <Plus className="size-4" aria-hidden="true" />
          Someone used this
        </button>
      )}
      <p role="status" className="mt-1 text-[13px] text-muted empty:hidden">
        {saved}
      </p>
    </div>
  );
}

/** The id of the card on the same tab where promotions are added. */
export const MANAGE_ANCHOR = "manage-promotions";

export function PromotionResults({ data, summary, ai, ...changes }: { data: PromotionsSection; summary: CitedText | undefined; ai: boolean } & Changes) {
  const rows = usePaged(data.rows, 3);
  return (
    <Panel title="Promotion results" origin={data.origin} intro="Each deal over its whole run (up to 180 days).">
      <Summary summary={summary} ai={ai} />
      {data.rows.length === 0 ? (
        <div className="mt-3 rounded-2xl border border-dashed border-line-strong p-4 text-[14px]">
          <p className="font-semibold">No promotions yet</p>
          <p className="mt-1 text-muted">Add a deal to your listing, and you’ll see here how many people saw it and used it.</p>
          <a href={`#${MANAGE_ANCHOR}`} className={cn(smallButton, "mt-3")}>
            Add a promotion
          </a>
        </div>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {rows.shown.map((row) => {
            const verdict = VERDICTS[row.verdict];
            const Icon = verdict.icon;
            return (
              <li key={row.id} className="py-4 last:pb-0">
                <article aria-label={row.title}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold break-words">{row.title}</h3>
                      <p className="text-[13px] text-muted">
                        {row.running ? `Running until ${formatMonthDay(row.endsOn)}` : `Ended ${formatMonthDay(row.endsOn)}`}
                      </p>
                    </div>
                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold", verdict.style)}>
                      <Icon className="size-3.5" aria-hidden="true" />
                      {verdict.label}
                    </span>
                  </div>
                  <dl className="mt-2 grid grid-cols-3 gap-2">
                    {[
                      ["Seen", row.views.toLocaleString("en-US")],
                      ["Used", row.redemptions.toLocaleString("en-US")],
                      [row.revenueEstimated ? "Est. sales" : "Sales", row.revenue === null ? "–" : formatValue(row.revenue, "money")],
                    ].map(([label, value]) => (
                      <div key={label} className="flex flex-col-reverse justify-end rounded-xl bg-surface-2 p-2.5">
                        <dt className="text-[12px] text-muted">{label}</dt>
                        <dd className="text-xl font-semibold tabular-nums">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[13px] text-muted">{row.reason}</p>
                  {row.running && <LogRedemption row={row} {...changes} />}
                </article>
              </li>
            );
          })}
        </ul>
      )}
      {rows.button && <div className="mt-3 flex flex-col">{rows.button}</div>}
      {data.rows.some((r) => r.revenueEstimated) && <p className="mt-3 text-[12px] text-muted">“Est. sales” is the number of uses times your average sale. It’s an estimate, not your books.</p>}
    </Panel>
  );
}
