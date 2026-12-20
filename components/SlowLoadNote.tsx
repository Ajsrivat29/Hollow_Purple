"use client";

import { useEffect, useState } from "react";

/** Explains a long wait: slow connection, or the dev server still compiling. */
export function SlowLoadNote({ afterMs = 4000 }: { afterMs?: number }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setShow(true), afterMs);
    return () => clearTimeout(t);
  }, [afterMs]);

  return (
    <p role="status" className="mb-3 text-[13px] text-muted empty:hidden">
      {show ? "Still loading. This is taking longer than usual." : null}
    </p>
  );
}
