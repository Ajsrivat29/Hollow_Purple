"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";

const waiting = (
  <div className="center-screen" role="status">
    Loading…
  </div>
);

// Browser only: these read local storage, the clock and the microphone as they start.
const PublicApp = dynamic(() => import("./PublicApp"), { ssr: false, loading: () => waiting });

export function PublicLoader() {
  return (
    <Suspense fallback={waiting}>
      <PublicApp />
    </Suspense>
  );
}
