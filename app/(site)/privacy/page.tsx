import type { Metadata } from "next";
import Link from "next/link";

import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Privacy — Essex Local",
  description: "What Essex Local keeps when you browse, sign in or manage a business, and who it is shared with.",
};

const SECTIONS: { title: string; points: string[] }[] = [
  {
    title: "Browsing the directory",
    points: [
      "You don’t need an account to search or browse.",
      "If you press “Near me”, your browser asks permission first. Your position is rounded to about 100 metres, sent with your search to sort by distance, and not saved.",
      "When a claimed business’s listing or website is opened or a button on it is used, we count it for that owner. We keep no name or address for the visitor: only a code that changes daily and differs between businesses, and the kind of site you came from.",
      "Your internet address is used briefly to limit abuse.",
    ],
  },
  {
    title: "Signing in",
    points: [
      "With Google, we ask only for your name, email address and Google account ID. We can’t see your password, mail, contacts or files.",
      "We keep an account for you: your email and Google ID as one-way fingerprints, your name encrypted, and when the account was made and last used.",
      "A cookie keeps you signed in for up to 7 days. While you are signed in, your session holds your email encrypted. Signing out deletes it.",
      "We use your sign-in only to give you your account and, if a business is registered to your email, its dashboard.",
    ],
  },
  {
    title: "Business owners",
    points: [
      "We keep what you give us to run your listing and website: your claim, site text and photos, promotions, uploaded sales or review files, notes and messages.",
      "Voice notes are turned into text by your browser. Only the text reaches us.",
      "Messages sent through the contact form on a published website are kept for that business’s owner.",
    ],
  },
  {
    title: "AI features",
    points: [
      "When you use a feature that writes or analyses text, the text it needs is sent to an AI service: Google Gemini, Groq, NVIDIA or OpenRouter.",
      "These are free services, and some may keep or learn from what is sent. Don’t put anything private or sensitive into AI features.",
    ],
  },
  {
    title: "Where it is kept and who sees it",
    points: [
      "The site runs on Vercel and saved data is kept in a Neon database. Maps are drawn with tiles from OpenFreeMap, which sees your internet address like any website you load.",
      "We don’t sell your information or use it for advertising.",
    ],
  },
  {
    title: "Your choices",
    points: [
      "You can sign out at any time, and remove Essex Local’s access in your Google Account under “Third-party connections”.",
      "To see or delete what we hold about you, write to the support email Google shows on the Essex Local sign-in screen.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[70vh] w-full max-w-[720px] px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-[28px] leading-tight font-bold tracking-tight sm:text-[34px]">Privacy</h1>
        <p className="mt-2 text-[16px] text-muted">
          What Essex Local, an independent directory of businesses in Essex County, New Jersey, keeps and why. Last updated December 5, 2026.
        </p>
        {SECTIONS.map((section) => (
          <section key={section.title} className="mt-8">
            <h2 className="text-[19px] font-semibold">{section.title}</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-muted">
              {section.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </section>
        ))}
        <p className="mt-10 text-sm">
          <Link href="/" className="font-medium underline decoration-line-strong underline-offset-2 hover:text-accent">
            Back to the directory
          </Link>
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
