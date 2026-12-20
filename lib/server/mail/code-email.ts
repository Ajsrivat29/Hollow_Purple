/** The emails the app sends, in plain text and HTML. Only digits and our own words go in, so nothing needs escaping. */
import type { MailMessage } from "./mailer.ts";

export function codeEmail(to: string, code: string, minutes: number, purpose = "sign-in"): MailMessage {
  const expiry = `It expires in ${minutes} minutes.`;
  const ignore = "If you didn't request this, ignore it.";
  return {
    to,
    subject: `Your Essex Local ${purpose} code`,
    text: `Your code is ${code}. ${expiry} ${ignore}`,
    html:
      `<!doctype html><html lang="en"><body style="margin:0;padding:32px 20px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1f">` +
      `<div style="max-width:420px;margin:0 auto;padding:28px;background:#ffffff;border-radius:16px">` +
      `<p style="margin:0 0 20px;font-size:15px;font-weight:600">Essex Local</p>` +
      `<p style="margin:0 0 8px;font-size:15px">Your code is</p>` +
      `<p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:6px;color:#0a7a5a">${code}</p>` +
      `<p style="margin:0;font-size:14px;line-height:1.5;color:#6e6e73">${expiry} ${ignore}</p>` +
      `</div></body></html>`,
  };
}

const EMAIL_CHANGED =
  "The owner email for your Essex Local business account was changed to a different address, and this one can no longer sign in. If you didn't do this, contact the person who runs this site.";

/** Tells the old address that the account moved. */
export function emailChangedNotice(to: string): MailMessage {
  return {
    to,
    subject: "Your Essex Local owner email was changed",
    text: EMAIL_CHANGED,
    html:
      `<!doctype html><html lang="en"><body style="margin:0;padding:32px 20px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1f">` +
      `<div style="max-width:420px;margin:0 auto;padding:28px;background:#ffffff;border-radius:16px">` +
      `<p style="margin:0 0 20px;font-size:15px;font-weight:600">Essex Local</p>` +
      `<p style="margin:0;font-size:15px;line-height:1.5">${EMAIL_CHANGED}</p>` +
      `</div></body></html>`,
  };
}
