"use client";

import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";

import { accountApi, describeError } from "@/components/account/api";
import { ChangeEmail } from "@/components/account/ChangeEmail";
import { statusOf } from "@/components/account/status";
import { DataSources } from "@/components/analytics/DataSources";
import { Card, Notice, secondaryButton } from "@/components/builder/fields";
import { Sources } from "@/components/radar/Sources";
import { Spinner } from "@/components/ui";
import type { RadarBoard } from "@/lib/radar/types";
import { Box, LoadError, TabSkeleton } from "./parts";
import { useDashboard, useRadar, useStore } from "./store";

const GMAIL_ANSWERS: Record<string, { tone: "ok" | "info" | "error"; text: string }> = {
  connected: { tone: "ok", text: "Gmail is connected, read-only. Tap “Check now” in your Inbox to bring messages in." },
  cancelled: { tone: "info", text: "Gmail wasn’t connected. Nothing changed." },
  no_access: { tone: "error", text: "Google didn’t grant permission to read your mail, so Gmail wasn’t connected." },
  failed: { tone: "error", text: "Connecting Gmail didn’t work. Please try again." },
};

function Profile() {
  const { account, business } = useStore();
  const status = statusOf(business);
  return (
    <Card>
      <article aria-label={business.name}>
        <h2 className="text-[17px] font-semibold tracking-tight">Account</h2>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[14px]">
          <dt className="text-muted">Business</dt>
          <dd className="break-words">{business.name}</dd>
          <dt className="text-muted">Owner email</dt>
          <dd className="break-all">{account.email}</dd>
          <dt className="text-muted">Plan</dt>
          <dd>Free</dd>
          <dt className="text-muted">Status</dt>
          <dd>
            <span className="font-semibold">{status.label}</span>
            <span className="block text-muted">{status.detail}</span>
            {business.awaitingReview && business.status !== "claimed" && <span className="block text-muted">New changes go public once your claim is approved.</span>}
          </dd>
        </dl>
      </article>
    </Card>
  );
}

function SignIn() {
  const { account, setAccount, onSignedOut } = useStore();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    setLeaving(true);
    setError(null);
    try {
      await accountApi.logout();
      // A full load, so nothing from the signed-in pages stays in the browser.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full load is the point
      window.location.assign("/account");
    } catch (err) {
      setError(describeError(err));
      setLeaving(false);
    }
  }

  return (
    <Box title="Sign-in">
      <div className="mt-2 flex flex-col gap-3 text-[14px]">
        <div>
          <p className="text-muted">Signed in as</p>
          <p className="font-semibold break-all">{account.name ? `${account.name} · ${account.email}` : account.email}</p>
          <p className="text-[13px] text-muted">
            Stays signed in until {new Date(account.sessionExpiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric" })}.
            {account.choices.length > 1 && ` ${account.choices.length} businesses use this email: switch between them at the top of the menu.`}
          </p>
        </div>
        <ChangeEmail onChanged={setAccount} onSignOut={() => void signOut()} onSignedOut={onSignedOut} />
        <div>
          <button type="button" className={secondaryButton} onClick={() => void signOut()} disabled={leaving}>
            {leaving ? <Spinner /> : <LogOut className="size-4" aria-hidden="true" />}
            Sign out
          </button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Box>
  );
}

export function SettingsTab() {
  const { onSignedOut, changed } = useStore();
  const numbers = useDashboard({ range: "30d" });
  const radar = useRadar();
  const [said, setSaid] = useState("");
  // Google's answer to connecting Gmail arrives in the address. This only renders in the browser.
  const [gmailAnswer] = useState(() => new URLSearchParams(window.location.search).get("gmail"));
  const ready = Boolean((numbers.data || numbers.error) && (radar.data || radar.error));

  // Shown once, then taken out of the address.
  useEffect(() => {
    if (!gmailAnswer) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("gmail")) return;
    url.searchParams.delete("gmail");
    window.history.replaceState(window.history.state, "", url);
  }, [gmailAnswer]);

  // Links elsewhere point at one section here, which only exists once the page has loaded.
  useEffect(() => {
    if (!ready) return;
    const id = window.location.hash.slice(1);
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [ready]);

  if (!ready) return <TabSkeleton tab="settings" label="Loading your settings…" />;
  const gmail = gmailAnswer ? GMAIL_ANSWERS[gmailAnswer] : undefined;
  const onBoard = (board: RadarBoard, message?: string) => {
    radar.setBoard(board);
    if (message !== undefined) setSaid(message);
  };

  return (
    <div className="flex flex-col gap-3">
      {gmail && <Notice tone={gmail.tone}>{gmail.text}</Notice>}
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-3">
          <Profile />
          <SignIn />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {numbers.data ? (
            <DataSources sources={numbers.data.sources} onDataChanged={() => changed({ ideas: true })} onSignedOut={onSignedOut} />
          ) : (
            <LoadError title="Your data sources didn’t load" message={numbers.error ?? ""} onRetry={numbers.retry} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3 md:col-span-2 xl:col-span-1">
          <div id="message-sources" tabIndex={-1} className="flex flex-col gap-2 outline-none">
            <p role="status" className={said ? "px-1 text-[14px] font-medium" : "sr-only"}>
              {said}
            </p>
            {radar.data ? (
              <Sources board={radar.data.board} now={radar.data.at} onBoard={onBoard} onSignedOut={onSignedOut} />
            ) : (
              <LoadError title="Message sources didn’t load" message={radar.error ?? ""} onRetry={radar.retry} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
