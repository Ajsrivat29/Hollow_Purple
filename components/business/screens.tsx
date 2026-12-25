"use client";

/**
 * The pages where both halves meet. Each is one page with Amicable's screen and
 * ours for the same subject; our parts sit inside `.essex`, which gives them
 * their own base styles (app/(business)/business.css).
 */
import { lazy, type ReactNode } from "react";

import { AiToolsTab } from "@/components/dashboard/AiToolsTab";
import { AnalyticsTab } from "@/components/dashboard/AnalyticsTab";
import { CustomersTab } from "@/components/dashboard/CustomersTab";
import { OverviewTab } from "@/components/dashboard/OverviewTab";
import { PromotionsTab } from "@/components/dashboard/PromotionsTab";
import { SettingsTab } from "@/components/dashboard/SettingsTab";
import { LoadError, TabSkeleton } from "@/components/dashboard/parts";
import { useRadar, useRangedDashboard, useStore } from "@/components/dashboard/store";
import { WebsiteTab } from "@/components/dashboard/WebsiteTab";
import { BuildWizard } from "@/components/builder/BuildWizard";
import { BusinessToolkit } from "@/components/BusinessToolkit";
import { SlowReplies } from "@/components/radar/Counter";
import { RadarPanel } from "@/components/radar/RadarPanel";
import { ThemesScreen } from "@/components/themes/ThemesScreen";
import { VoiceScreen } from "@/components/voice/VoiceScreen";
import { Card, Icon, PageHeader } from "@/amicable-embedded/src/components/ui";
import { useBiz } from "@/amicable-embedded/src/session";
import { LISTEN_EVENT } from "@/amicable-embedded/src/components/AmicableVoice";

const Dashboard = lazy(() => import("@/amicable-embedded/src/pages/app/DashboardPage"));
const Tools = lazy(() => import("@/amicable-embedded/src/pages/app/ToolsPage"));
const Customers = lazy(() => import("@/amicable-embedded/src/pages/app/CustomersPage"));
const Inbox = lazy(() => import("@/amicable-embedded/src/pages/app/InboxPage"));
const Write = lazy(() => import("@/amicable-embedded/src/pages/app/WritePage"));
const Receptionist = lazy(() => import("@/amicable-embedded/src/pages/app/ReceptionistPage"));
const Insights = lazy(() => import("@/amicable-embedded/src/pages/app/InsightsPage"));
const Settings = lazy(() => import("@/amicable-embedded/src/pages/app/SettingsPage"));

/** Our components, on their own base styles. */
function Ours({ children }: { children: ReactNode }) {
  return <div className="essex flex flex-col gap-3">{children}</div>;
}

export function OverviewScreen() {
  return (
    <Dashboard
      extra={
        <Ours>
          <OverviewTab />
        </Ours>
      }
    />
  );
}

export function AiToolsScreen() {
  return (
    <>
      <Tools />
      <Ours>
        <AiToolsTab />
      </Ours>
    </>
  );
}

export function CustomersScreen() {
  const { on } = useBiz();
  const directory = on("customers") || on("re_leads");
  return (
    <>
      {directory ? <Customers /> : <PageHeader title="Customers" icon="Users" subtitle="Turn on the Customer Directory in AI Tools to keep names and contact details here." />}
      <Ours>
        <CustomersTab />
      </Ours>
    </>
  );
}

/** Messages from email, reviews and paste (Reply Radar). Website chat and calls are Amicable's list above it. */
function Radar() {
  const radar = useRadar();
  if (!radar.data && !radar.error) return <TabSkeleton tab="customers" label="Loading your messages…" />;
  return radar.data ? (
    <>
      <RadarPanel radar={radar} />
      <SlowReplies counter={radar.data.board.counter} />
    </>
  ) : (
    <LoadError title="Your messages didn’t load" message={radar.error ?? ""} onRetry={radar.retry} />
  );
}

export function InboxScreen() {
  const { on } = useBiz();
  const conversations = ["inbox", "web_chat", "ai_receptionist"].some(on);
  return (
    <>
      {conversations ? <Inbox /> : <PageHeader title="Inbox" icon="Inbox" subtitle="Every customer message in one place." />}
      <Ours>
        <Radar />
      </Ours>
    </>
  );
}

export function PromotionsScreen() {
  const { on } = useBiz();
  return (
    <>
      <PageHeader title="Promotions" icon="Megaphone" subtitle="Your offers, what they brought in, and drafts for the next one." />
      <Ours>
        <PromotionsTab />
      </Ours>
      {(on("marketing") || on("upsell")) && <Write />}
    </>
  );
}

export function WebsiteScreen() {
  const { on, business } = useBiz();
  const reachable: { tool: string; label: string; href: string; icon: string }[] = [
    { tool: "web_chat", label: "Customer chat", href: `/ask/${business.slug}`, icon: "MessageCircle" },
    { tool: "online_ordering", label: "Online ordering", href: `/order/${business.slug}`, icon: "ShoppingBag" },
    { tool: "ai_receptionist", label: "Call simulator", href: `/call/${business.slug}`, icon: "PhoneCall" },
  ];
  return (
    <>
      <PageHeader title="Website" icon="Globe" subtitle="Your public page, your directory listing and the ways customers can reach you." />
      <Ours>
        <WebsiteTab />
      </Ours>
      <Card title="Pages you can share with customers">
        {reachable.some((r) => on(r.tool)) ? (
          <div className="row" style={{ flexWrap: "wrap" }}>
            {reachable
              .filter((r) => on(r.tool))
              .map((r) => (
                <a key={r.tool} className="b" href={r.href} target="_blank" rel="noreferrer">
                  <Icon name={r.icon} size={16} /> {r.label} ↗
                </a>
              ))}
          </div>
        ) : (
          <p className="small muted">Customer chat, online ordering and the AI receptionist are off. Turn one on in AI Tools and its page appears here.</p>
        )}
      </Card>
      {(on("ai_receptionist") || on("web_chat")) && <Receptionist />}
    </>
  );
}

export function AnalyticsScreen() {
  const { on } = useBiz();
  const dates = useRangedDashboard().data?.range;
  return (
    <>
      <PageHeader title="Analytics" icon="BarChart3" subtitle="Visits, your website, and your recorded orders and sales." />
      <Ours>
        <AnalyticsTab />
      </Ours>
      {on("insights") && <Insights range={dates} />}
    </>
  );
}

export function SettingsScreen() {
  return (
    <>
      <Settings />
      <Ours>
        <SettingsTab />
      </Ours>
    </>
  );
}

export function StudioScreen() {
  const { business } = useStore();
  return (
    <Ours>
      <BuildWizard key={business.businessId} businessId={business.businessId} />
    </Ours>
  );
}

export function BusinessToolsScreen() {
  const { business: listing } = useStore();
  const { business } = useBiz();
  return (
    <Ours>
      <BusinessToolkit key={listing.businessId} business={{ id: listing.businessId, name: listing.name, address: [business.address, business.city].filter(Boolean).join(", ") }} />
    </Ours>
  );
}

/** Keyed by business, so nothing of the last one stays. */
export function VoicePageScreen() {
  const { business } = useStore();
  const { aiAvailable } = useBiz();
  return (
    <Ours>
      <VoiceScreen key={business.businessId} onTalk={aiAvailable ? () => window.dispatchEvent(new Event(LISTEN_EVENT)) : undefined} />
    </Ours>
  );
}

export function ThemesPageScreen() {
  return (
    <Ours>
      <ThemesScreen />
    </Ours>
  );
}
