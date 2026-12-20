/**
 * A stand-in for Google sign-in, for the browser tests only. It behaves like the
 * real thing where it matters: a consent page, a one-time code, PKCE and the
 * client secret checked at the token address, and a really signed ID token.
 * Asked for read-only Gmail, it also plays a small mailbox.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.MOCK_GOOGLE_PORT ?? 4011);
const base = `http://127.0.0.1:${port}`;
const CLIENT_ID = process.env.MOCK_GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.MOCK_GOOGLE_CLIENT_SECRET;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const codes = new Map();
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
/** Access and refresh tokens handed out, to the mailbox they open. */
const grants = new Map();
const revoked = new Set();

const escape = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const send = (res, status, body, type = "application/json") => res.writeHead(status, { "content-type": type }).end(body);
const readBody = async (req) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  return new URLSearchParams(text);
};

function consent(params) {
  const hidden = [...params].map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`).join("");
  return `<!doctype html><title>Fake Google</title><h1>Fake Google sign-in</h1>
<form method="post" action="/choose">${hidden}
<label>Google email <input name="email"></label>
<label>Name <input name="name"></label>
<label><input type="checkbox" name="verified" checked> Email verified</label>
<button name="answer" value="yes">Allow</button><button name="answer" value="no">Cancel</button></form>`;
}

function idToken(user, nonce) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", kid: "e2e", typ: "JWT" });
  const body = b64({
    iss: base,
    aud: CLIENT_ID,
    sub: createHash("sha256").update(user.email.toLowerCase()).digest("hex").slice(0, 21),
    email: user.email,
    email_verified: user.verified,
    name: user.name,
    nonce,
    iat: now,
    exp: now + 3600,
  });
  return `${head}.${body}.${createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey).toString("base64url")}`;
}

/**
 * A stand-in for Google's One Tap script. It stays silent unless a test puts
 * {email, name} in localStorage, so other tests never see the card.
 */
const oneTapScript = `(() => {
  let config, card;
  window.google = { accounts: { id: {
    initialize: (options) => { config = options; },
    cancel: () => { card?.remove(); card = undefined; },
    prompt: () => {
      const who = JSON.parse(localStorage.getItem("fake-one-tap") || "null");
      if (!who || card) return;
      card = document.createElement("div");
      card.style.cssText = "position:fixed;top:72px;right:16px;z-index:100;background:#fff;color:#000;padding:12px;border-radius:8px";
      const button = document.createElement("button");
      button.textContent = "Continue as " + who.name;
      button.onclick = async () => {
        const query = new URLSearchParams({ client_id: config.client_id, nonce: config.nonce, email: who.email, name: who.name });
        const body = await (await fetch("${base}/gsi/credential?" + query)).json();
        config.callback({ credential: body.credential });
      };
      card.append(button);
      document.body.append(card);
    },
  } } };
})();`;

createServer(async (req, res) => {
  const url = new URL(req.url, base);
  if (url.pathname === "/health") return send(res, 200, "{}");
  if (url.pathname === "/certs") return send(res, 200, JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "e2e" }] }));
  if (url.pathname === "/gsi/client") return send(res, 200, oneTapScript, "text/javascript");
  if (url.pathname === "/gsi/credential") {
    res.setHeader("access-control-allow-origin", "*");
    // The tests add their own header to every request, so the browser asks first.
    if (req.method === "OPTIONS") return res.writeHead(204, { "access-control-allow-headers": "*" }).end();
    const q = url.searchParams;
    if (q.get("client_id") !== CLIENT_ID) return send(res, 400, "{}");
    return send(res, 200, JSON.stringify({ credential: idToken({ email: q.get("email"), name: q.get("name"), verified: true }, q.get("nonce")) }));
  }
  if (url.pathname === "/authorize") {
    const ok = url.searchParams.get("client_id") === CLIENT_ID && url.searchParams.get("code_challenge_method") === "S256";
    return ok ? send(res, 200, consent(url.searchParams), "text/html") : send(res, 400, "{}");
  }
  if (url.pathname === "/choose" && req.method === "POST") {
    const form = await readBody(req);
    const back = new URL(form.get("redirect_uri"));
    back.searchParams.set("state", form.get("state"));
    if (form.get("answer") !== "yes") back.searchParams.set("error", "access_denied");
    else {
      const code = randomBytes(16).toString("hex");
      codes.set(code, {
        user: { email: form.get("email"), name: form.get("name"), verified: form.get("verified") === "on" },
        nonce: form.get("nonce"),
        challenge: form.get("code_challenge"),
        redirect: form.get("redirect_uri"),
        scope: form.get("scope"),
      });
      back.searchParams.set("code", code);
    }
    return res.writeHead(303, { location: back.toString() }).end();
  }
  if (url.pathname === "/token" && req.method === "POST") {
    const form = await readBody(req);
    if (form.get("grant_type") === "refresh_token") {
      const mailbox = grants.get(form.get("refresh_token"));
      if (!mailbox || revoked.has(form.get("refresh_token")) || form.get("client_secret") !== CLIENT_SECRET) return send(res, 400, JSON.stringify({ error: "invalid_grant" }));
      const access = randomBytes(16).toString("hex");
      grants.set(access, mailbox);
      return send(res, 200, JSON.stringify({ access_token: access }));
    }
    const grant = codes.get(form.get("code"));
    codes.delete(form.get("code"));
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (!grant || form.get("client_secret") !== CLIENT_SECRET || challenge !== grant.challenge || form.get("redirect_uri") !== grant.redirect) {
      return send(res, 400, JSON.stringify({ error: "invalid_grant" }));
    }
    if (grant.scope === GMAIL) {
      const access = randomBytes(16).toString("hex");
      const refresh = randomBytes(16).toString("hex");
      grants.set(access, grant.user.email).set(refresh, grant.user.email);
      return send(res, 200, JSON.stringify({ access_token: access, refresh_token: refresh, scope: GMAIL }));
    }
    return send(res, 200, JSON.stringify({ id_token: idToken(grant.user, grant.nonce) }));
  }
  if (url.pathname === "/revoke" && req.method === "POST") {
    revoked.add((await readBody(req)).get("token"));
    return send(res, 200, "{}");
  }
  if (url.pathname.startsWith("/gmail/v1/users/me/")) {
    const mailbox = grants.get((req.headers.authorization ?? "").replace("Bearer ", ""));
    if (!mailbox) return send(res, 401, "{}");
    const at = url.pathname.slice("/gmail/v1/users/me".length);
    const data = Buffer.from("Do you cater small lunches? I saw your shop on Essex Local.").toString("base64url");
    if (at === "/profile") return send(res, 200, JSON.stringify({ emailAddress: mailbox }));
    if (at === "/messages") return send(res, 200, JSON.stringify({ messages: [{ id: "e2e1", threadId: "e2et1" }] }));
    if (at === "/messages/e2e1") {
      const headers = [{ name: "From", value: "Gina Mailer <gina@example.com>" }, { name: "Subject", value: "Lunch catering" }];
      return send(res, 200, JSON.stringify({ id: "e2e1", threadId: "e2et1", internalDate: String(Date.now() - 3_600_000), payload: { mimeType: "text/plain", headers, body: { data } } }));
    }
    if (at === "/threads/e2et1") return send(res, 200, JSON.stringify({ messages: [] }));
    return send(res, 404, "{}");
  }
  return send(res, 404, "{}");
}).listen(port, "127.0.0.1");
