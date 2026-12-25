// Business analytics from recorded orders, appointments and paid invoices only.
import { useState } from "react";
import { api } from "../../api";
import { useBiz } from "../../session";
import { Markdown } from "../../components/Markdown";
import { AiOffNote, Card, Empty, ErrorNote, Icon, Note, PageHeader, Spinner, useAction, useLoad } from "../../components/ui";
import type { Insights } from "../../../shared/platformTypes";
import { DailyChart, HourChart, TopItemsTable, WeekdayChart } from "./overview/Charts";

/** `range` comes from the date picker higher up the page; without one this shows its own. */
export default function InsightsPage({ range }: { range?: { from: string; to: string } | undefined }) {
  const { b, aiAvailable } = useBiz();
  const [days, setDays] = useState(30);
  const { data, error } = useLoad<Insights>(b(range ? `/insights?from=${range.from}&to=${range.to}` : `/insights?days=${days}`));
  const [advice, setAdvice] = useState<string | null>(null);
  const act = useAction();
  const getAdvice = async () => {
    const r = await act.run(() => api<{ text: string | null; reason?: string }>(b("/insights/advice"), { method: "POST" }));
    if (r) setAdvice(r.text ?? r.reason ?? null);
  };
  return (
    <>
      <PageHeader
        title="Orders and sales"
        icon="TrendingUp"
        subtitle="Patterns from your own recorded activity. If there's no data, nothing is estimated or made up."
        actions={range ? undefined : (
          <div className="chips" role="group" aria-label="Range">
            {[7, 30, 90].map((d) => <button key={d} className="chip" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
          </div>
        )}
      />
      <ErrorNote error={error} />
      {!data ? <Spinner /> : !data.hasData ? (
        <Card><Empty icon="BarChart3" title="Not enough activity yet">Insights appear once orders, appointments or paid invoices are recorded.</Empty></Card>
      ) : (
        <>
          <div className="stat-row">{data.totals.map((t) => <div key={t.label} className="stat"><b>{t.value}</b><span>{t.label}</span></div>)}</div>
          <p className="tiny faint">Based on: {data.sources.join(", ")}.</p>
          <div className="ov essex grid grid-cols-12 gap-4">
            <div className="col-span-12"><DailyChart data={data} /></div>
            <div className="col-span-12 xl:col-span-6"><WeekdayChart data={data} /></div>
            <div className="col-span-12 xl:col-span-6"><HourChart data={data} /></div>
            {data.topItems.length > 0 && <div className="col-span-12"><TopItemsTable data={data} /></div>}
          </div>
          <Card title={<><Icon name="Sparkles" /> Suggestions from your data</>} actions={<button className="b b-sm" disabled={act.busy || !aiAvailable} onClick={getAdvice}>{act.busy ? "Thinking…" : advice ? "Refresh" : "Get suggestions"}</button>}>
            <div className="stack-sm">
              <AiOffNote available={aiAvailable} />
              <ErrorNote error={act.error} />
              {advice ? <><Markdown text={advice} /><Note tone="info">Suggestions use only the numbers above. Not financial advice.</Note></> : <p className="small muted">AI ideas for staffing, promotions and scheduling based only on these patterns.</p>}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
