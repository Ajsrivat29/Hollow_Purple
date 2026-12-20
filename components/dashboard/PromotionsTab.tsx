"use client";

import { Promotions } from "@/components/account/Promotions";
import { AssistPanel } from "@/components/assist/AssistPanel";
import { MANAGE_ANCHOR, PromotionResults } from "@/components/analytics/PromotionResults";
import { Box, DemoNote, LoadError, TabSkeleton } from "./parts";
import { useDashboard, useInsights, useStore } from "./store";

export function PromotionsTab() {
  const { business, setAccount, onSignedOut, changed } = useStore();
  const numbers = useDashboard({ range: "30d" });
  const { insights } = useInsights();
  const board = numbers.data;

  if (!board && !numbers.error) return <TabSkeleton tab="promotions" label="Loading your promotions…" />;
  return (
    <div className="flex flex-col gap-3">
      <DemoNote demo={board?.demo ?? false} />
      {/* Two columns that stack on their own, so Quiet-Hour Fill sits right under the offers however tall the results are. */}
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Box id={MANAGE_ANCHOR} title="Offers on your listing">
            <article aria-label={business.name}>
              <Promotions
                business={business}
                onSignedOut={onSignedOut}
                onAccount={(account) => {
                  setAccount(account);
                  changed();
                }}
              />
            </article>
          </Box>
          <AssistPanel feature="quiet" />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {board ? (
            <PromotionResults
              data={board.promotions}
              summary={insights.view?.summaries.promotions}
              ai={insights.view?.mode === "ai"}
              onDataChanged={() => changed({ ideas: true })}
              onSignedOut={onSignedOut}
            />
          ) : (
            <LoadError title="Your results didn’t load" message={numbers.error ?? ""} onRetry={numbers.retry} />
          )}
          <AssistPanel feature="proof" />
        </div>
      </div>
    </div>
  );
}
