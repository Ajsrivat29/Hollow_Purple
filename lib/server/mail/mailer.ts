/**
 * Outgoing email behind one small interface, so the provider is chosen by
 * configuration and can be swapped: Gmail (or any SMTP server) with an app
 * password, Resend, or a development mock that prints to the server console.
 *
 * Not marked "server-only" so unit tests can import it, but it must never be
 * imported from client components.
 */
import nodemailer from "nodemailer";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where an answer should go, when not back to Essex Local. */
  replyTo?: string;
  /** Somebody's correspondence rather than a code of ours: its content is never written to a log. */
  private?: boolean;
}

export interface Mailer {
  readonly provider: "smtp" | "resend" | "console";
  /** Delivers the message. Throws MailError if it could not be handed off. */
  send(message: MailMessage): Promise<void>;
}

export type MailConfig =
  | { provider: "smtp"; host: string; port: number; user: string; password: string; from: string }
  | { provider: "resend"; apiKey: string; from: string }
  | { provider: "console" };

/** `reason` is a short code that is safe to log: never a server reply, an address or a credential. */
export class MailError extends Error {
  reason: string;
  constructor(reason: string) {
    super(`email could not be sent (${reason})`);
    this.name = "MailError";
    this.reason = reason;
  }
}

/** DEVELOPMENT ONLY: prints the whole message, code included, to the server console. */
export function consoleMailer(log: (line: string) => void = console.log): Mailer {
  return {
    provider: "console",
    async send(message) {
      if (message.private) {
        log(`[mail:console] a private message was "sent" (${message.text.length} characters; nothing about it is logged)`);
        return;
      }
      log(`[mail:console] to=${message.to} subject="${message.subject}"\n${message.text}`);
    },
  };
}

type Transport = { sendMail(options: Record<string, unknown>): Promise<unknown> };
type TransportFactory = (options: Record<string, unknown>) => Transport;

const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "::1";

export function smtpMailer(
  config: Extract<MailConfig, { provider: "smtp" }>,
  createTransport: TransportFactory = (options) => nodemailer.createTransport(options) as unknown as Transport,
): Mailer {
  let transport: Transport | null = null;
  return {
    provider: "smtp",
    async send(message) {
      transport ??= createTransport({
        host: config.host,
        port: config.port,
        // 465 is TLS from the first byte. Other ports must upgrade with STARTTLS before the password is sent.
        secure: config.port === 465,
        requireTLS: config.port !== 465 && !isLoopback(config.host),
        auth: { user: config.user, pass: config.password },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });
      try {
        await transport.sendMail({
          from: { name: "Essex Local", address: config.from },
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        });
      } catch (err) {
        const code = (err as { code?: unknown }).code;
        throw new MailError(typeof code === "string" && /^[A-Z_]{2,24}$/.test(code) ? code : "smtp-error");
      }
    },
  };
}

/** https://resend.com (free tier). */
export function resendMailer(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): Mailer {
  return {
    provider: "resend",
    async send(message) {
      let res: Response;
      try {
        res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ from, to: message.to, subject: message.subject, text: message.text, html: message.html, ...(message.replyTo ? { reply_to: message.replyTo } : {}) }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new MailError("network");
      }
      if (!res.ok) throw new MailError(`http-${res.status}`);
    },
  };
}

export function createMailer(config: MailConfig): Mailer {
  if (config.provider === "smtp") return smtpMailer(config);
  if (config.provider === "resend") return resendMailer(config.apiKey, config.from);
  return consoleMailer();
}
