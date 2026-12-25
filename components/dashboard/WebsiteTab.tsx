"use client";

import { ExternalLink, Pencil } from "lucide-react";
import Link from "next/link";

import { STUDIO, statusOf } from "@/components/account/status";
import { Card, primaryButton, secondaryButton } from "@/components/builder/fields";
import { Preview } from "@/components/builder/Preview";
import { cn } from "@/components/ui";
import { STUDIO_PATH } from "@/lib/dashboard/tabs";
import { Box, LoadError } from "./parts";
import { useSite, useStore } from "./store";

const previewHeight = "h-[calc(100dvh-310px)] min-h-[380px]";
const part = "mt-4 border-t border-line pt-4";

export function WebsiteTab() {
  const { business } = useStore();
  const site = useSite();
  const studio = STUDIO[business.websiteStatus];
  const status = statusOf(business);
  const html = site.data?.html;

  return (
    // Stretched, so the two cards end level.
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Card>
        <article aria-label={business.name}>
          <h2 className="text-[19px] font-semibold tracking-tight">Website Studio</h2>
          <p className="mt-2 text-[14px] font-semibold">{status.label}</p>
          <p className="text-[14px] text-muted">{studio.detail}</p>
          {business.awaitingReview && business.status !== "claimed" && <p className="text-[14px] text-muted">New changes go public once your claim is approved.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href={STUDIO_PATH} className={primaryButton}>
              <Pencil className="size-4" aria-hidden="true" />
              {studio.action}
            </Link>
            {business.siteUrl && (
              <a href={business.siteUrl} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                <ExternalLink className="size-4" aria-hidden="true" />
                View live website
              </a>
            )}
          </div>

          <div className={part}>
            <h3 className="text-[15px] font-semibold">Directory listing</h3>
            {business.listed ? (
              <Link href={`/?q=${encodeURIComponent(business.name)}`} className={cn(secondaryButton, "mt-2")}>
                Find it in the directory
              </Link>
            ) : (
              <p className="mt-0.5 text-[14px] text-muted">We can’t find this listing in the directory right now.</p>
            )}
          </div>

          <div className={part}>
            <h3 className="text-[15px] font-semibold">Visitor insights</h3>
            <dl className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  ["Listing views", business.insights.listingViews],
                  ["Website visits", business.insights.websiteViews],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex flex-col-reverse rounded-2xl bg-surface-2 p-3">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="text-[28px] leading-tight font-semibold tracking-tight">{value.toLocaleString("en-US")}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-1.5 text-[13px] text-muted">Last {business.insights.days} days. Your own visits while signed in aren’t counted.</p>
          </div>
        </article>
      </Card>

      {site.error && !site.data ? (
        <LoadError title="The preview didn’t load" message={site.error} onRetry={site.retry} />
      ) : (
        <Box title="Preview" className="flex flex-col">
          <div className="mt-3 flex flex-1 flex-col">
            {!site.data ? (
              <div data-testid="loading">
                <p role="status" className="sr-only">
                  Loading the preview…
                </p>
                <div aria-hidden="true" className={cn("animate-pulse rounded-[22px] bg-surface-2", previewHeight)} />
              </div>
            ) : html ? (
              <Preview html={html} dirty={false} height={previewHeight} />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong px-5 py-10 text-center text-[14px]">
                <p className="font-semibold">Nothing to preview yet</p>
                <p className="mt-1 max-w-sm text-muted">
                  {business.siteUrl ? "Open your live website with the button beside this." : `Use “${studio.action}” to have a page drafted from your details. You’ll see it here before anyone else does.`}
                </p>
              </div>
            )}
          </div>
        </Box>
      )}
    </div>
  );
}
