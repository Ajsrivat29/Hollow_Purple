"use client";

import { useEffect } from "react";

import { accountApi } from "@/components/account/api";
import { SiteApiError } from "@/components/builder/api";

interface GoogleId {
  initialize: (options: Record<string, unknown>) => void;
  prompt: () => void;
  cancel: () => void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } };
  }
}

const loading = new Map<string, Promise<void>>();

/** Adds Google's script to the page once. A failed load can be tried again. */
function loadScript(src: string): Promise<void> {
  let wait = loading.get(src);
  if (!wait) {
    wait = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading.delete(src);
        script.remove();
        reject(new Error("could not load Google sign-in"));
      };
      document.head.append(script);
    });
    loading.set(src, wait);
  }
  return wait;
}

/**
 * Google's "Continue as …" card for a signed-out visitor: one click signs in, or
 * signs up. Google decides whether to show it (not without a signed-in Google
 * account, and not for a while after someone closes it).
 */
export function GoogleOneTap() {
  useEffect(() => {
    let stopped = false;
    let shown: GoogleId | undefined;

    async function finish(credential: string) {
      try {
        const { next } = await accountApi.oneTapSignIn(credential);
        // A full load, so every part of the page sees the new session.
        window.location.assign(next);
      } catch (err) {
        const status = err instanceof SiteApiError ? err.status : 0;
        const why = status === 409 ? "use_code" : status === 429 ? "busy" : "failed";
        window.location.assign(new URL(`/account?google=${why}`, window.location.origin));
      }
    }

    void (async () => {
      try {
        const offer = await accountApi.oneTap();
        if (stopped || !offer.enabled) return;
        await loadScript(offer.scriptUrl);
        shown = window.google?.accounts?.id;
        if (stopped || !shown) return;
        shown.initialize({
          client_id: offer.clientId,
          nonce: offer.nonce,
          callback: ({ credential }: { credential: string }) => void finish(credential),
          context: "signin",
          auto_select: false,
          cancel_on_tap_outside: false,
          itp_support: true,
          use_fedcm_for_prompt: true,
        });
        shown.prompt();
      } catch {
        /* no card: "Sign in" and "Continue with Google" still work */
      }
    })();

    return () => {
      stopped = true;
      shown?.cancel();
    };
  }, []);

  return null;
}
