import { describe, expect, it, vi } from "vitest";

import { loadServerEnv, redactSecrets, type ServerEnv } from "@/lib/server/env";
import { codeEmail } from "@/lib/server/mail/code-email";
import { consoleMailer, MailError, resendMailer, smtpMailer, type MailConfig } from "@/lib/server/mail/mailer";
import { mailSender } from "@/lib/server/sites/otp";

const message = codeEmail("owner@example.com", "042137", 10);
const gmail: Extract<MailConfig, { provider: "smtp" }> = {
  provider: "smtp",
  host: "smtp.gmail.com",
  port: 465,
  user: "sender@gmail.com",
  password: "abcdabcdabcdabcd",
  from: "sender@gmail.com",
};

function envFrom(vars: Record<string, string>): ServerEnv {
  const result = loadServerEnv(vars);
  if (!result.ok) throw new Error(result.problems.join("; "));
  return result.env;
}

describe("the code email", () => {
  it("has the code, the expiry and the ignore line in plain text and HTML", () => {
    expect(message.text).toBe("Your code is 042137. It expires in 10 minutes. If you didn't request this, ignore it.");
    for (const part of ["042137", "It expires in 10 minutes.", "ignore it"]) expect(message.html).toContain(part);
    expect(message.subject).not.toContain("042137");
  });
});

describe("mailers", () => {
  it("the development mailer prints the code to the console", async () => {
    const lines: string[] = [];
    await consoleMailer((l) => lines.push(l)).send(message);
    expect(lines.join("\n")).toContain("Your code is 042137.");
  });

  it("SMTP uses TLS from the start on 465 and insists on STARTTLS elsewhere", async () => {
    const seen: Record<string, unknown>[] = [];
    const sent: Record<string, unknown>[] = [];
    const factory = (options: Record<string, unknown>) => {
      seen.push(options);
      return { sendMail: async (m: Record<string, unknown>) => void sent.push(m) };
    };
    await smtpMailer(gmail, factory).send(message);
    await smtpMailer({ ...gmail, port: 587 }, factory).send(message);
    expect(seen[0]).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "sender@gmail.com", pass: "abcdabcdabcdabcd" } });
    expect(seen[1]).toMatchObject({ port: 587, secure: false, requireTLS: true });
    expect(sent[0]).toMatchObject({ to: "owner@example.com", from: { address: "sender@gmail.com" }, text: message.text, html: message.html });
  });

  it("an SMTP failure carries a short reason, never the server's reply", async () => {
    const mailer = smtpMailer(gmail, () => ({
      sendMail: async () => {
        throw Object.assign(new Error("535 bad password abcdabcdabcdabcd for sender@gmail.com"), { code: "EAUTH" });
      },
    }));
    const err = await mailer.send(message).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect((err as MailError).reason).toBe("EAUTH");
    expect((err as MailError).message).not.toContain("abcd");
  });

  it("Resend gets the message over HTTPS, and a refusal throws", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await resendMailer("re_test_key_123456", "codes@example.com", fetchImpl).send(message);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(init.body as string)).toMatchObject({ from: "codes@example.com", to: "owner@example.com", text: message.text });
    const refused = resendMailer("re_test_key_123456", "codes@example.com", async () => new Response("no", { status: 403 }));
    await expect(refused.send(message)).rejects.toMatchObject({ reason: "http-403" });
  });

  it("listing claims can use the same mailer, for email only", async () => {
    const sent: string[] = [];
    const sender = mailSender({ provider: "smtp", send: async (m) => void sent.push(m.text) });
    await sender.send({ channel: "email", value: "a@b.example", masked: "a**@b.example" }, "123456");
    expect(sent[0]).toContain("123456");
    await expect(sender.send({ channel: "phone", value: "9735550142", masked: "(***) ***-0142" }, "123456")).rejects.toMatchObject({ status: 422 });
  });
});

describe("choosing the mailer from the environment", () => {
  it("prints to the console in development when nothing is set, and has none in production", () => {
    expect(envFrom({}).mail).toEqual({ provider: "console" });
    expect(envFrom({ NODE_ENV: "production", SESSION_SECRET: "s".repeat(40), APP_URL: "https://essex.example", SITES_DATA_DIR: "/var/data/essex" }).mail).toBeNull();
  });

  it("uses Gmail SMTP when a user and app password are given, removing Google's spaces", () => {
    expect(envFrom({ SMTP_USER: "sender@gmail.com", SMTP_PASSWORD: "abcd abcd abcd abcd" }).mail).toEqual(gmail);
  });

  it("uses Resend when its key and sender are set, and lets MAIL_PROVIDER decide", () => {
    const both = { SMTP_USER: "sender@gmail.com", SMTP_PASSWORD: "abcdabcdabcdabcd", RESEND_API_KEY: "re_test_key_123456", OTP_FROM_EMAIL: "codes@example.com" };
    expect(envFrom(both).mail?.provider).toBe("smtp");
    expect(envFrom({ ...both, MAIL_PROVIDER: "resend" }).mail).toEqual({ provider: "resend", apiKey: "re_test_key_123456", from: "codes@example.com" });
    expect(envFrom({ ...both, MAIL_PROVIDER: "console" }).mail).toEqual({ provider: "console" });
  });

  it("reports an incomplete or unsafe choice by name only", () => {
    for (const vars of [
      { MAIL_PROVIDER: "smtp", SMTP_USER: "sender@gmail.com" },
      { MAIL_PROVIDER: "resend" },
      { MAIL_PROVIDER: "console", NODE_ENV: "production", SESSION_SECRET: "s".repeat(40) },
      { SMTP_PASSWORD: "tiny" },
    ]) {
      const result = loadServerEnv(vars);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.problems.join(" ")).not.toContain("tiny");
    }
  });

  it("redacts the SMTP password from any logged text", () => {
    const env = envFrom({ SMTP_USER: "sender@gmail.com", SMTP_PASSWORD: "abcdabcdabcdabcd" });
    expect(redactSecrets("auth failed for abcdabcdabcdabcd", env)).toBe("auth failed for [redacted]");
  });
});
