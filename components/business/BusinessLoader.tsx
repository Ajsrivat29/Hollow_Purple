"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";

const waiting = (
  <div className="center-screen" role="status">
    Opening your workspace…
  </div>
);

// Browser only: the screens read local storage, the clock and the microphone as they start.
const BusinessApp = dynamic(() => import("./BusinessApp"), { ssr: false, loading: () => waiting });

export function BusinessLoader() {
  return (
    <Suspense fallback={waiting}>
      <BusinessApp />
    </Suspense>
  );
}
