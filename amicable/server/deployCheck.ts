// Setup mistakes that would otherwise fail quietly on serverless hosting. Pure (takes the
// environment as an argument) so it can be tested; server/vercel.ts logs each line as an error at boot.
/** Role claim inside a legacy Supabase JWT key ("anon" or "service_role"), or null if the key isn't one. */
function jwtRole(key: string): string | null {
  const m = /^eyJ[\w-]+\.([\w-]+)\.[\w-]+$/.exec(key);
  if (!m) return null;
  try {
    return (JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as { role?: string }).role ?? null;
  } catch {
    return null;
  }
}

/** What's wrong with the cloud-storage and session settings, in plain words. Empty when all is well. */
export function deployWarnings(env: NodeJS.ProcessEnv, onVercel: boolean): string[] {
  const out: string[] = [];
  const url = env.SUPABASE_URL?.trim() ?? "";
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const cloud = !!url && !!key;

  if (!url && !key) {
    if (onVercel) out.push("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set: accounts and businesses are kept on each Vercel server separately and are NOT shared between them.");
  } else if (!url) {
    out.push("SUPABASE_URL is missing (only the key is set): cloud storage is off.");
  } else if (!key) {
    out.push("SUPABASE_SERVICE_ROLE_KEY is missing (only the URL is set): cloud storage is off.");
  }

  if (url) {
    if (!/^https?:\/\//i.test(url)) out.push("SUPABASE_URL must start with https:// (use the project URL, like https://abcd1234.supabase.co).");
    else if (/\/(rest|storage|auth)\/v1|\/dashboard/i.test(url)) out.push("SUPABASE_URL must be the project URL only, without /rest/v1, /storage/v1 or a dashboard path.");
  }
  if (key) {
    if (/^Bearer\s/i.test(key)) out.push("SUPABASE_SERVICE_ROLE_KEY should be the bare key, without the word Bearer in front.");
    else if (/^sb_publishable_/.test(key) || jwtRole(key) === "anon") out.push("SUPABASE_SERVICE_ROLE_KEY holds a public key (anon / publishable). The server needs the secret key (service_role or sb_secret_...), or every read and write is refused.");
  }

  const secret = env.SESSION_SECRET?.trim() ?? ""; // same rule as sessionSecret() in auth.ts: 16+ characters
  if ((cloud || onVercel) && secret.length < 16) {
    out.push("SESSION_SECRET is missing or shorter than 16 characters: a sign-in only works on the server that made it, so people get signed out as requests land on other servers.");
  }
  return out;
}
