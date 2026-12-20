/**
 * Sends one test message with the configured mailer, to confirm that real email
 * works before relying on it for sign-in codes.
 *
 *   npm run mail:check                     (sends to your own sender address)
 *   npm run mail:check -- someone@you.com
 *
 * Reads .env and .env.local. Prints no password or key.
 */
import { loadServerEnv } from "../lib/server/env.ts";
import { createMailer, MailError } from "../lib/server/mail/mailer.ts";

const result = loadServerEnv();
if (!result.ok) {
  console.error("Environment problems (values are never shown):");
  for (const p of result.problems) console.error(`  - ${p}`);
  process.exit(1);
}
const mail = result.env.mail;
if (!mail || mail.provider === "console") {
  console.error("No email provider is set up, so nothing would be sent.");
  console.error("For Gmail, add these two lines to .env.local (see .env.example):");
  console.error("  SMTP_USER=you@gmail.com");
  console.error("  SMTP_PASSWORD=your 16-letter app password");
  process.exit(1);
}

const to = process.argv[2] ?? mail.from;
const text = "This is a test from Essex Local. If you can read it, sign-in codes can be delivered.";
try {
  await createMailer(mail).send({ to, subject: "Essex Local email test", text, html: `<p>${text}</p>` });
  console.log(`PASS  ${mail.provider} accepted a message for ${to}. Check that inbox (and its spam folder).`);
} catch (err) {
  const reason = err instanceof MailError ? err.reason : "unknown";
  console.error(`FAIL  ${mail.provider} did not accept the message (${reason}).`);
  if (reason === "EAUTH") console.error("      The user name or app password was refused.");
  process.exit(1);
}
