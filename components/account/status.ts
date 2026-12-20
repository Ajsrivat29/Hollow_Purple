import type { AccountBusiness } from "@/lib/account/api";

const STATUS: Record<string, { label: string; detail: string }> = {
  claimed: { label: "Registered", detail: "Your email is confirmed. Your website isn’t published yet." },
  published: { label: "Website live", detail: "Your website is published and linked from your listing." },
  taken_down: { label: "Website taken down", detail: "Your website is offline. You can bring it back from Website Studio." },
};

/** Where the business stands, in words for its owner. */
export const statusOf = (business: Pick<AccountBusiness, "status" | "awaitingReview">) =>
  business.awaitingReview && business.status === "claimed"
    ? { label: "Waiting for review", detail: "A person has to approve your claim before anything goes public. You can get your website and promotions ready now." }
    : (STATUS[business.status] ?? STATUS.claimed);

/** Website Studio, by what there is to work on. An activated owner is never offered to "create" one. */
export const STUDIO: Record<AccountBusiness["websiteStatus"], { action: string; detail: string }> = {
  published: { action: "Edit website", detail: "Your page is live. Edit it whenever something changes." },
  draft: { action: "Edit website", detail: "You have a saved draft that isn’t public." },
  none: { action: "Improve your listing", detail: "No website yet. Website Studio drafts a page from your details for you to edit before anything is public." },
};
