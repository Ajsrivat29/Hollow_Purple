"use client";

import { useEffect, useRef, useState } from "react";

import { accountApi, describeError } from "@/components/account/api";
import { CodeStep } from "@/components/account/CodeStep";
import { EmailStep } from "@/components/account/EmailStep";
import { SignInChoice } from "@/components/account/SignInChoice";
import { BusinessChooser, UserHome } from "@/components/account/UserHome";
import { SiteApiError } from "@/components/builder/api";
import { Notice } from "@/components/builder/fields";
import type { AccountView, RequestCodeResponse } from "@/lib/account/api";
import { landingFor, OWNER_DASHBOARD } from "@/lib/account/landing";
import { announceAuth } from "@/lib/account/events";

type Screen =
  | { name: "loading" }
  | { name: "method" }
  | { name: "email"; email: string; returning: boolean }
  | { name: "code"; email: string; resendAt: number; devCode?: string }
  | { name: "home"; account: AccountView };

type Note = { tone: "info" | "error" | "warn"; text: string };

/** What to say when Google sends someone back without signing them in (or not as an owner). An email code is only suggested where one can be sent. */
function googleNote(reason: string, emailCodes: boolean): Note | null {
  const or = (text: string) => (emailCodes ? `${text}, or use an email code.` : `${text}.`);
  const notes: Record<string, Note> = {
    cancelled: { tone: "info", text: or("Google sign-in was cancelled. You can try again") },
    failed: { tone: "error", text: or("Google sign-in didn’t work. Please try again") },
    unverified: { tone: "error", text: or("That Google account’s email isn’t verified, so we can’t use it. Verify it with Google") },
    use_code: {
      tone: "warn",
      text: emailCodes ? "Please sign in to this email with a code instead." : "This email already belongs to a different Google account here. Sign in with that one.",
    },
    busy: { tone: "warn", text: "Too many sign-in attempts. Please wait a while and try again." },
    unavailable: { tone: "warn", text: emailCodes ? "Google sign-in isn’t set up here yet. Use an email code." : "Sign-in isn’t set up here yet." },
    ...(emailCodes ? { confirm: { tone: "info" as const, text: "You’re signed in. To open a business registered to this email, confirm it once with a code." } } : {}),
  };
  return Object.hasOwn(notes, reason) ? notes[reason] : null;
}

/**
 * A reload on the code screen (phones often reload a tab after a trip to the
 * mail app) comes back to it. Only the typed email and two times are kept, in
 * this tab, never the code.
 */
const PENDING_KEY = "el.account.pending";
interface Pending {
  email: string;
  resendAt: number;
  expiresAt: number;
}

const pending = {
  save(value: Pending) {
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(value));
    } catch {
      /* storage unavailable: a reload starts over */
    }
  },
  load(): Pending | null {
    try {
      const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as Pending | null;
      return value && typeof value.email === "string" && value.expiresAt > Date.now() ? value : null;
    } catch {
      return null;
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      /* nothing to clear */
    }
  },
};

/**
 * Sign in or sign up: Google, or email → code. Then a user's list of websites,
 * or for an owner their dashboard (after picking a business, if they have several).
 */
export function AccountScreen() {
  const [screen, setScreen] = useState<Screen>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [google, setGoogle] = useState(false);
  const [emailCodes, setEmailCodes] = useState(true);
  const [note, setNote] = useState<Note | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const justSignedIn = useRef(false);

  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      const returned = new URLSearchParams(window.location.search).get("google");
      // If this can't be asked, offer both: each says so itself if it can't be used.
      const ways = await accountApi.me(ctrl.signal).then(
        (me) => ({ google: me.google, emailCodes: me.emailCodes }),
        () => ({ google: true, emailCodes: true }),
      );
      let signedIn = false;
      try {
        const { account } = await accountApi.session(ctrl.signal);
        pending.clear();
        // An owner with a business open belongs on their dashboard.
        if (landingFor(account) === OWNER_DASHBOARD) return window.location.replace(OWNER_DASHBOARD);
        signedIn = true;
        setGoogle(ways.google);
        setEmailCodes(ways.emailCodes);
        setScreen({ name: "home", account });
        announceAuth();
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (!(err instanceof SiteApiError && err.status === 401)) setError(describeError(err));
        const saved = ways.emailCodes ? pending.load() : null;
        setGoogle(ways.google);
        setEmailCodes(ways.emailCodes);
        setScreen(
          saved
            ? { name: "code", email: saved.email, resendAt: saved.resendAt }
            : ways.google || !ways.emailCodes
              ? { name: "method" }
              : { name: "email", email: "", returning: false },
        );
      }
      if (returned) {
        // Someone already signed in has nothing to be told about an attempt that didn't finish.
        setNote(signedIn && returned !== "confirm" ? null : googleNote(returned, ways.emailCodes));
        // Said once: a reload or a shared link shouldn't repeat it.
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
    })();
    return () => ctrl.abort();
  }, []);

  // After a code is accepted, move focus to the new heading so screen reader users know they are in.
  // Not on a plain page load, where focus belongs at the top of the page.
  useEffect(() => {
    if (screen.name !== "home" || !justSignedIn.current) return;
    justSignedIn.current = false;
    heading.current?.focus();
  }, [screen.name]);

  function toCode(email: string, response: RequestCodeResponse) {
    const resendAt = Date.now() + response.resendInSeconds * 1000;
    pending.save({ email, resendAt, expiresAt: Date.now() + response.expiresInSeconds * 1000 });
    setError(null);
    setScreen({ name: "code", email, resendAt, ...(response.devCode ? { devCode: response.devCode } : {}) });
  }

  const signedOutScreen = (): Screen => (google ? { name: "method" } : { name: "email", email: "", returning: true });

  async function signOut() {
    setSigningOut(true);
    setError(null);
    setNote(null);
    try {
      await accountApi.logout();
      setScreen(signedOutScreen());
      announceAuth();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSigningOut(false);
    }
  }

  if (screen.name === "loading") {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <div className="h-9 w-2/3 animate-shimmer rounded-xl bg-surface-2" />
        <div className="mt-2 h-56 animate-shimmer rounded-[22px] bg-surface-2" />
        <span role="status" className="sr-only">
          Loading
        </span>
      </div>
    );
  }

  async function choose(businessId: string) {
    setChoosing(businessId);
    setError(null);
    try {
      await accountApi.chooseBusiness(businessId);
      window.location.assign(OWNER_DASHBOARD);
    } catch (err) {
      setError(describeError(err));
      setChoosing(null);
    }
  }

  const home = screen.name === "home" ? screen : null;
  const kind = !home ? null : home.account.role === "user" ? "user" : "choose";
  const [title, intro] = {
    method: ["Sign in or sign up", "Find local businesses as a user, or manage your own as its owner."],
    email: ["Continue with email", "Sign in or sign up. We’ll send a 6-digit code to your inbox."],
    code: ["Enter your code", "Type or paste the 6-digit code from the email."],
    user: ["Your dashboard", "Every local business website, in one place."],
    choose: ["Choose a business", "Pick the business to manage. You can switch at any time."],
  }[kind ?? (screen.name as "method" | "email" | "code")];
  const openCodeStep = (email: string) => {
    setNote(null);
    setError(null);
    setScreen({ name: "email", email, returning: true });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="local-hero rounded-[24px] border border-line bg-surface px-5 py-6 sm:px-7 sm:py-8">
        <h1 ref={heading} tabIndex={-1} className="font-display text-3xl leading-tight font-semibold tracking-tight text-balance outline-none sm:text-[2.5rem]">
          {title}
        </h1>
        <p className="mt-2 text-[16px] text-muted">{intro}</p>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {screen.name === "method" && <SignInChoice emailCodes={emailCodes} onUseCode={() => openCodeStep("")} />}

      {screen.name === "email" && (
        <>
          <EmailStep initialEmail={screen.email} focusInput={screen.returning} onSent={toCode} />
          {google && (
            <p className="text-[14px] text-muted">
              Or{" "}
              <a href="/api/auth/google/start" className="font-semibold text-accent underline underline-offset-2">
                continue with Google
              </a>{" "}
              instead.
            </p>
          )}
        </>
      )}

      {screen.name === "code" && (
        <CodeStep
          key={screen.email}
          email={screen.email}
          resendAt={screen.resendAt}
          devCode={screen.devCode}
          onResent={(response) => toCode(screen.email, response)}
          onVerified={(account) => {
            pending.clear();
            // An owner signing in goes straight to their shop's dashboard.
            if (landingFor(account) === OWNER_DASHBOARD) return window.location.assign(OWNER_DASHBOARD);
            justSignedIn.current = true;
            setError(null);
            setNote(null);
            setScreen({ name: "home", account });
            announceAuth();
          }}
          onChangeEmail={() => {
            pending.clear();
            setError(null);
            setScreen({ name: "email", email: screen.email, returning: true });
          }}
        />
      )}

      {home && kind === "user" && (
        <UserHome
          account={home.account}
          emailCodes={emailCodes}
          signingOut={signingOut}
          onSignOut={() => void signOut()}
          onUseCode={() => openCodeStep(home.account.email)}
        />
      )}

      {home && kind === "choose" && (
        <BusinessChooser account={home.account} signingOut={signingOut} busy={choosing} onSignOut={() => void signOut()} onChoose={(id) => void choose(id)} />
      )}
    </div>
  );
}
