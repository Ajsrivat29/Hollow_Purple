"use client";

import { SiteMessage } from "@/components/SiteMessage";
import { primaryButton } from "@/components/builder/fields";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <SiteMessage title="This page couldn’t load" description="Try loading it again, or head back to the Essex Local directory.">
      <button type="button" className={primaryButton} onClick={retry}>Try again</button>
    </SiteMessage>
  );
}
