"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { accountApi, describeError, signedOut } from "@/components/account/api";
import type { AccountView } from "@/lib/account/api";
import { announceAuth } from "@/lib/account/events";

export type Session = { state: "loading" } | { state: "ready"; account: AccountView } | { state: "out" } | { state: "failed"; message: string };

/** Who is signed in, asked again on every page change and whenever the page is looked at again. */
export function useOwnerSession(pathname: string) {
  const [session, setSession] = useState<Session>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  /** Whose session was last seen: an email, null for nobody, undefined before the first answer. */
  const who = useRef<string | null | undefined>(undefined);

  const recheck = useCallback(() => setAttempt((a) => a + 1), []);
  const onSignedOut = useCallback(() => {
    pending.current?.abort();
    who.current = null;
    setSession({ state: "out" });
    announceAuth();
  }, []);
  /** A change that answered with the new account is newer than any question still on its way. */
  const setAccount = useCallback((account: AccountView) => {
    pending.current?.abort();
    who.current = account.email;
    setSession({ state: "ready", account });
    announceAuth();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    /** Signed in or out somewhere else: anything else listening has to hear of it too. */
    const seen = (email: string | null) => {
      const changed = who.current !== undefined && who.current !== email;
      who.current = email;
      if (changed) announceAuth();
    };
    accountApi.session(controller.signal).then(
      ({ account }) => {
        if (controller.signal.aborted) return;
        setSession({ state: "ready", account });
        seen(account.email);
      },
      (err: Error) => {
        if (controller.signal.aborted || err.name === "AbortError") return;
        if (signedOut(err)) {
          setSession({ state: "out" });
          seen(null);
        }
        // A passing failure doesn't take away a workspace that's already up.
        else setSession((old) => (old.state === "ready" ? old : { state: "failed", message: describeError(err) }));
      },
    );
    return () => controller.abort();
  }, [pathname, attempt]);

  useEffect(() => {
    const looked = () => {
      if (document.visibilityState === "visible") recheck();
    };
    document.addEventListener("visibilitychange", looked);
    return () => document.removeEventListener("visibilitychange", looked);
  }, [recheck]);

  return { session, recheck, onSignedOut, setAccount };
}
