import { Timer } from "lucide-react";

import { Card } from "@/components/builder/fields";
import type { Counter } from "@/lib/radar/types";
import { dollars, duration } from "./format";

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-surface-2 p-3">
      <dt className="text-[12px] font-medium text-muted">{label}</dt>
      <dd className="text-[19px] leading-tight font-semibold tracking-tight break-words">{value}</dd>
      {note && <dd className="text-[12px] leading-snug text-muted">{note}</dd>}
    </div>
  );
}

/** The proof of value: how long customers wait, and what is waiting now. */
export function SlowReplies({ counter }: { counter: Counter }) {
  const { averageReplyMs, answered, waiting, oldestWaitingMs, waitingValue, waitingUnpriced } = counter;
  return (
    <Card>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
        <Timer className="size-4 text-accent" aria-hidden="true" />
        Slow replies cost you
      </h2>
      <p className="mt-2" data-testid="average-reply">
        <span className="block text-[34px] leading-none font-semibold tracking-tight">{averageReplyMs === null ? "—" : duration(averageReplyMs)}</span>
        <span className="mt-1 block text-[13px] text-muted">
          {averageReplyMs === null ? "Your average reply time appears after your first reply." : `average time to reply, over ${answered} ${answered === 1 ? "reply" : "replies"} in the last 30 days`}
        </span>
      </p>
      <dl className="mt-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
        <Figure label="Waiting now" value={String(waiting)} />
        <Figure label="Longest wait" value={oldestWaitingMs === null ? "—" : duration(oldestWaitingMs)} />
        <Figure
          label="Money waiting"
          value={waitingValue ? dollars(waitingValue) : "—"}
          {...(waitingUnpriced ? { note: `${waitingValue ? "plus " : ""}${waitingUnpriced} with no figure` } : {})}
        />
      </dl>
      <p className="mt-2 text-[12px] leading-snug text-muted">
        Timed from when a message reached Reply Radar. Money counts only figures a customer wrote or prices you list, on leads and bookings still unanswered.
      </p>
    </Card>
  );
}
