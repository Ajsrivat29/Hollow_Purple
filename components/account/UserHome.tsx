import { LogOut } from "lucide-react";
import Link from "next/link";

import { WebsiteDirectory } from "@/components/account/WebsiteDirectory";
import { Card, primaryButton, secondaryButton } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import type { AccountView } from "@/lib/account/api";

interface Props {
  account: AccountView;
  signingOut: boolean;
  onSignOut: () => void;
  onUseCode: () => void;
  /** Whether a code can be emailed here. */
  emailCodes: boolean;
}

const signOutButton = (signingOut: boolean, onSignOut: () => void) => (
  <button type="button" className={secondaryButton} onClick={onSignOut} disabled={signingOut}>
    {signingOut ? <Spinner /> : <LogOut className="size-4" aria-hidden="true" />}
    Sign out
  </button>
);

/** The user dashboard, for a signed-in person with no business: who they are, and every local business website. No business data. */
export function UserHome({ account, signingOut, onSignOut, onUseCode, emailCodes }: Props) {
  return (
    <>
      <Card className="flex flex-col gap-4">
        <div>
          <p className="text-[13px] text-muted">Signed in as</p>
          <p className="font-semibold break-words">{account.name ?? account.email}</p>
          {account.name && <p className="text-[14px] break-all text-muted">{account.email}</p>}
          <p className="mt-1 text-[14px] text-muted">Role: User</p>
        </div>
        {account.confirmByCode && emailCodes ? (
          <div className="rounded-2xl bg-surface-2 p-4">
            <p className="text-[14px]">Own a business registered to this email? Google doesn’t run this mailbox, so confirm it with a code first.</p>
            <button type="button" className={cn(secondaryButton, "mt-3 h-10 text-[14px]")} onClick={onUseCode}>
              Use email code
            </button>
          </div>
        ) : (
          <p className="text-[15px] text-muted">
            {account.confirmByCode
              ? "Google doesn’t run this mailbox, so a business registered to it can’t be opened here yet."
              : "No business is registered to this email, so there are no shop analytics here."}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Link href="/" className={primaryButton}>
            Browse the directory
          </Link>
          {signOutButton(signingOut, onSignOut)}
        </div>
      </Card>
      <WebsiteDirectory />
    </>
  );
}

/** An owner of several businesses picks one. Only their own are ever listed. */
export function BusinessChooser({
  account,
  signingOut,
  busy,
  onSignOut,
  onChoose,
}: { account: AccountView; signingOut: boolean; busy: string | null; onSignOut: () => void; onChoose: (businessId: string) => void }) {
  return (
    <Card className="flex flex-col gap-4">
      <p className="text-[15px] text-muted">
        <span className="break-all">{account.email}</span> is registered to {account.choices.length} businesses.
      </p>
      <ul className="flex flex-col gap-2" aria-label="Your businesses">
        {account.choices.map((choice) => (
          <li key={choice.businessId}>
            <button
              type="button"
              className={cn(secondaryButton, "w-full justify-between text-left")}
              onClick={() => onChoose(choice.businessId)}
              disabled={busy !== null}
            >
              <span className="min-w-0 truncate">{choice.name}</span>
              {busy === choice.businessId && <Spinner />}
            </button>
          </li>
        ))}
      </ul>
      <div>{signOutButton(signingOut, onSignOut)}</div>
    </Card>
  );
}
