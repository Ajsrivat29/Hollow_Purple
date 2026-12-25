// The signed-in workspace: sidebar navigation built from the tools this business has
// turned on, a business switcher, and the routed pages.
//
// Essex Local decides who is signed in and which business is on show. Where one of our
// screens covers the same ground as one of these, the two are one page (components/business).
import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Menu as MenuIcon } from "lucide-react";
import { accountApi } from "@/components/account/api";
import { useRadar, useStore } from "@/components/dashboard/store";
import { AiToolsScreen, AnalyticsScreen, BusinessToolsScreen, CustomersScreen, InboxScreen, OverviewScreen, PromotionsScreen, SettingsScreen, StudioScreen, ThemesPageScreen, VoicePageScreen, WebsiteScreen } from "@/components/business/screens";
import { api } from "../api";
import { BizProvider, useBiz } from "../session";
import { Icon, Spinner } from "./ui";
import { WakeToggle } from "./AmicableVoice";
import { BrandLogo } from "./BrandLogo";
import { AmicableVoice } from "./AmicableVoice";
import { Notifier } from "./Notifier";
import { CommandBar } from "./CommandBar";
import { forgetPersonal } from "../personal";

const Assistant = lazy(() => import("../pages/app/AssistantPage"));
const Documents = lazy(() => import("../pages/app/DocumentsPage"));
const DocumentDetail = lazy(() => import("../pages/app/DocumentDetailPage"));
const DocumentNew = lazy(() => import("../pages/app/DocumentNewPage"));
const CustomerDetail = lazy(() => import("../pages/app/CustomerDetailPage"));
const Leads = lazy(() => import("../pages/app/LeadsPage"));
const Listings = lazy(() => import("../pages/app/ListingsPage"));
const Tasks = lazy(() => import("../pages/app/TasksPage"));
const Appointments = lazy(() => import("../pages/app/AppointmentsPage"));
const Finance = lazy(() => import("../pages/app/FinancePage"));
const InvoiceDetail = lazy(() => import("../pages/app/InvoiceDetailPage"));
const MenuManager = lazy(() => import("../pages/app/MenuPage"));
const Kitchen = lazy(() => import("../pages/KitchenPage"));

// Browser-tab titles for each workspace section (the first path segment after /app).
const PAGE_TITLES: Record<string, string> = {
  "": "Overview", assistant: "Amicable", tools: "AI Tools", "ai-tools": "AI Tools", inbox: "Inbox", receptionist: "Website", website: "Website", leads: "Lead Pipeline",
  customers: "Customers", promotions: "Promotions", write: "Promotions", appointments: "Appointments", kitchen: "Kitchen Display", menu: "Menu", listings: "Listings", tasks: "Tasks & Reminders",
  documents: "Documents", finance: "Finance", insights: "Analytics", settings: "Settings",
};

interface NavItem { to: string; label: string; icon: string; show: boolean; count?: number; end?: boolean }

function Sidebar({ onNavigate, waiting }: { onNavigate: () => void; waiting: number }) {
  const { business, on, role } = useBiz();
  const { account, business: listing, onSignedOut } = useStore();
  const any = (...ids: string[]) => ids.some(on);
  const restaurant = any("menu", "kitchen_display", "online_ordering");
  // Real-estate pages aren't useful to a restaurant, even if those tools were turned on.
  const isRestaurant = business.categories.includes("restaurant");
  const sections: { title: string | null; items: NavItem[] }[] = [
    {
      title: null,
      items: [
        { to: "/app", label: "Overview", icon: "LayoutDashboard", show: true, end: true },
        { to: "/app/assistant", label: "Amicable", icon: "Sparkles", show: true },
        { to: "/app/tools", label: "AI Tools", icon: "Grid3x3", show: true },
      ],
    },
    {
      title: "Customers",
      items: [
        { to: "/app/inbox", label: "Inbox", icon: "Inbox", show: true, count: waiting },
        // Calls and emails go through Amicable now (just ask it); the pages still open by URL.
        { to: "/app/leads", label: "Lead Pipeline", icon: "KanbanSquare", show: on("re_leads") && !isRestaurant },
        { to: "/app/customers", label: "Customers", icon: "Users", show: true },
        { to: "/app/appointments", label: "Appointments", icon: "CalendarDays", show: on("appointments") },
      ],
    },
    {
      title: "Grow",
      items: [
        { to: "/app/promotions", label: "Promotions", icon: "Megaphone", show: true },
        { to: "/app/website", label: "Website", icon: "Globe", show: true },
        { to: "/app/insights", label: "Analytics", icon: "BarChart3", show: true },
      ],
    },
    {
      title: restaurant ? "Restaurant" : null,
      items: [
        { to: "/app/kitchen", label: "Kitchen Display", icon: "ChefHat", show: on("kitchen_display") },
        { to: "/app/menu", label: "Menu", icon: "UtensilsCrossed", show: on("menu") },
      ],
    },
    {
      title: "Work",
      items: [
        { to: "/app/listings", label: "Listings", icon: "House", show: on("re_listings") && !isRestaurant },
        { to: "/app/tasks", label: "Tasks & Reminders", icon: "CheckSquare", show: on("tasks") },
        { to: "/app/documents", label: "Documents", icon: "FileText", show: any("documents", "doc_generator", "form_assistant") },
        { to: "/app/finance", label: "Finance", icon: "Wallet", show: any("invoices", "expenses") },
      ],
    },
  ];

  // Full loads, so nothing from the business left behind stays in the browser.
  const switchTo = async (businessId: string) => {
    try {
      await accountApi.chooseBusiness(businessId);
    } catch {
      return onSignedOut();
    }
    // Stays on the same section; a record's own page belongs to the business being left.
    window.location.assign(window.location.pathname.split("/").slice(0, 3).join("/"));
  };

  const logout = async () => {
    await accountApi.logout().catch(() => undefined);
    forgetPersonal();
    window.location.replace("/");
  };

  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <a className="sb-brand" href="/dashboard"><BrandLogo className="on-dark" /></a>
      <div className="biz-switch">
        {account.choices.length > 1 ? (
          <>
            <label className="sr-only" htmlFor="biz-switch">Business shown</label>
            <select id="biz-switch" value={listing.businessId} onChange={(e) => void switchTo(e.target.value)}>
              {account.choices.map((c) => <option key={c.businessId} value={c.businessId}>{c.name}</option>)}
            </select>
          </>
        ) : (
          <p className="biz-name" title={listing.name}>{listing.name}</p>
        )}
      </div>
      <nav className="sb-nav" aria-label="Business sections" onClick={onNavigate}>
        {sections.map((s, i) => {
          const items = s.items.filter((x) => x.show);
          if (!items.length) return null;
          return (
            <div key={i}>
              {s.title && <div className="sb-section">{s.title}</div>}
              {items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `sb-link${isActive ? " active" : ""}`}>
                  <Icon name={it.icon} size={17} /> {it.label}
                  {!!it.count && <span className="count">{it.count}</span>}
                </NavLink>
              ))}
            </div>
          );
        })}
        <div className="sb-section">Business</div>
        <NavLink to="/app/settings" className={({ isActive }) => `sb-link${isActive ? " active" : ""}`}><Icon name="Settings" size={17} /> Settings</NavLink>
        <a className="sb-link" href={`/ask/${business.slug}`} target="_blank" rel="noreferrer"><Icon name="Store" size={17} /> Customer chat ↗</a>
        <a className="sb-link" href="/#results"><Icon name="Store" size={17} /> Directory</a>
      </nav>
      <div className="sb-foot">
        <WakeToggle />
        <div className="sb-user">
          <span className="avatar">{(account.name || account.email).split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase()}</span>
          <div className="grow"><b title={account.email}>{account.name || account.email}</b><span>{role}</span></div>
          <button className="icon-btn" onClick={() => void logout()} aria-label="Sign out" title="Sign out"><Icon name="LogOut" size={17} /></button>
        </div>
      </div>
    </aside>
  );
}

function Shell() {
  const { business, on, b } = useBiz();
  const { changed } = useStore();
  const radar = useRadar();
  const [open, setOpen] = useState(false);
  const [needsReply, setNeedsReply] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!["inbox", "web_chat", "ai_receptionist"].some(on)) return;
    const load = () => api<unknown[]>(b("/conversations?status=needs_reply")).then((x) => setNeedsReply(x.length)).catch(() => undefined);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [b, on, loc.pathname]);
  useEffect(() => {
    const section = loc.pathname.split("/")[2] ?? "";
    const page = PAGE_TITLES[section];
    document.title = page ? `${page} · ${business.name}` : `${business.name} · Essex Local`;
  }, [business.name, loc.pathname, loc.search]);
  const gate = (tool: string | string[], el: React.ReactNode) => ((Array.isArray(tool) ? tool : [tool]).some(on) ? el : <Navigate to="/app/tools" replace />);
  return (
    <div className={`shell${open ? " nav-open" : ""}`}>
      <Sidebar onNavigate={() => setOpen(false)} waiting={needsReply + (radar.data?.board.counter.waiting ?? 0)} />
      <div className="main-col">
        <div className="topline">
          <button className="icon-btn" onClick={() => setOpen(true)} aria-label="Open navigation"><MenuIcon size={20} /></button>
          <b>{business.name}</b>
        </div>
        {business.isDemo && <div className="demo-strip">Demo workspace · sample data · nothing real is sent</div>}
        <main className="content" id="main">
          <Suspense fallback={<Spinner />}>
            <Routes key={refresh}>
              {/* Every screen keeps its /app address; lib/dashboard/paths translates it for the browser. */}
              <Route path="/app">
              <Route index element={<OverviewScreen />} />
              <Route path="overview" element={<Navigate to="/app" replace />} />
              <Route path="assistant" element={<Assistant />} />
              <Route path="tools" element={<AiToolsScreen />} />
              <Route path="ai-tools/voice" element={<VoicePageScreen />} />
              <Route path="ai-tools/business-tools" element={<BusinessToolsScreen />} />
              <Route path="documents" element={gate(["documents", "doc_generator", "form_assistant"], <Documents />)} />
              <Route path="documents/new" element={gate("doc_generator", <DocumentNew />)} />
              <Route path="documents/:id" element={gate(["documents", "doc_generator", "form_assistant"], <DocumentDetail />)} />
              <Route path="promotions" element={<PromotionsScreen />} />
              <Route path="write" element={<PromotionsScreen />} />
              <Route path="write/:kind" element={<PromotionsScreen />} />
              <Route path="customers" element={<CustomersScreen />} />
              <Route path="customers/themes" element={<ThemesPageScreen />} />
              <Route path="customers/:id" element={gate(["customers", "re_leads"], <CustomerDetail />)} />
              <Route path="leads" element={gate("re_leads", <Leads />)} />
              <Route path="listings" element={gate("re_listings", <Listings />)} />
              <Route path="tasks" element={gate("tasks", <Tasks />)} />
              <Route path="appointments" element={gate("appointments", <Appointments />)} />
              <Route path="inbox" element={<InboxScreen />} />
              <Route path="website" element={<WebsiteScreen />} />
              <Route path="website/studio" element={<StudioScreen />} />
              <Route path="receptionist" element={<WebsiteScreen />} />
              <Route path="finance" element={gate(["invoices", "expenses"], <Finance />)} />
              <Route path="finance/:id" element={gate("invoices", <InvoiceDetail />)} />
              <Route path="insights" element={<AnalyticsScreen />} />
              <Route path="menu" element={gate("menu", <MenuManager />)} />
              <Route path="kitchen" element={gate("kitchen_display", <Kitchen />)} />
              <Route path="settings" element={<SettingsScreen />} />
              <Route path="*" element={<Navigate to="/app" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </main>
      </div>
      <AmicableVoice onChanged={() => { setRefresh((n) => n + 1); changed(); }} />
      <Notifier />
      <CommandBar />
    </div>
  );
}

export default function AppShell({ bid }: { bid: string }) {
  return (
    <BizProvider bid={bid} fallback={<Spinner label="Opening your workspace…" />}>
      <Shell />
    </BizProvider>
  );
}
