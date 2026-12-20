"use client";

import { ArrowRight, BriefcaseBusiness, Clock, Globe, Mic, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { STUDIO } from "@/components/account/status";
import { AssistPanel } from "@/components/assist/AssistPanel";
import { Recommendations } from "@/components/analytics/Recommendations";
import { tabHref, VOICE_PATH } from "@/lib/dashboard/tabs";
import { DemoNote, TabSkeleton } from "./parts";
import { useDashboard, useInsights, useStore } from "./store";

function ToolCard({ href, icon: Icon, title, text }: { href: string; icon: LucideIcon; title: string; text: string }) {
  return (
    <li className="flex">
      <Link
        href={href}
        className="flex w-full items-center gap-3 rounded-[22px] border border-line bg-surface p-4 shadow-soft transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
          <Icon className="size-6" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold tracking-tight">{title}</span>
          <span className="block text-[13px] text-muted">{text}</span>
        </span>
        <ArrowRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function AiToolsTab() {
  const { business, onSignedOut, changed } = useStore();
  const numbers = useDashboard({ range: "30d" });
  const { insights, retry, set } = useInsights();
  if (!numbers.data && !numbers.error) return <TabSkeleton tab="ai-tools" label="Loading your tools…" />;
  return (
    <div className="flex flex-col gap-3">
      <DemoNote demo={numbers.data?.demo ?? false} />
      <Recommendations insights={insights} onRetry={retry} onInsights={set} onDataChanged={() => changed()} onSignedOut={onSignedOut} />
      <ul aria-label="Tools" className="grid gap-3 md:grid-cols-2">
        <ToolCard href={VOICE_PATH} icon={Mic} title="Voice Inbox" text="Say what happened. Get to-dos, supply notes, replies and a post to approve." />
        <ToolCard href={tabHref("website")} icon={Globe} title="Website Studio" text={`${STUDIO[business.websiteStatus].detail} Opens on the Website tab.`} />
        <ToolCard href={`/business-tools/${encodeURIComponent(business.businessId)}`} icon={BriefcaseBusiness} title="Business tools" text="Find a nearby shop to team up with, and draft a joint promotion. Only you can open this." />
        <ToolCard href={tabHref("promotions")} icon={Clock} title="Quiet-Hour Fill and Proof it worked" text="Draft an offer for your slowest hours, and see whether a promotion worked. On the Promotions tab." />
      </ul>
      <div className="grid gap-3 lg:grid-cols-2">
        <AssistPanel feature="brief" />
        <AssistPanel feature="swap" />
      </div>
    </div>
  );
}
