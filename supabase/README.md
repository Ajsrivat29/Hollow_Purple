# Supabase setup for Amicable

Only needed for the Vercel deployment. Local `npm run dev` and Render use SQLite and don't touch Supabase.

1. **Run the migration once**: Supabase dashboard → SQL Editor → paste `migrations/0001_amicable.sql` → Run. Safe to re-run.
2. **Set these in Vercel** (Project → Settings → Environment Variables, for Production *and* Preview):
   - `SUPABASE_URL`: the project URL, e.g. `https://abcd1234.supabase.co` (no `/rest/v1`).
   - `SUPABASE_SERVICE_ROLE_KEY`: the **secret** key (legacy `service_role` JWT, or the newer `sb_secret_...`). Never the anon / publishable key. Server-only: it must never get a `VITE_` prefix or be committed.
   - `SESSION_SECRET`: 16+ random characters (`openssl rand -hex 32`), the same on every deployment, so a sign-in works on any server.
3. **Check it**: open `https://<your-site>/api/health`. `"cloud":"ok"` means the key is accepted and the bucket and tables are there. `"off"` means the two Supabase variables aren't set. `"error"` means something is wrong; the function log (Vercel → Logs) says what, starting with `[cloud]` or `[config]`.
4. **RLS**: the migration turns row-level security on with no policies. In the dashboard's Table Editor each `amicable_*` table should show "RLS enabled". The `amicable` Storage bucket should be **private**.

A save that fails still answers the person normally (the change is on that server), but the response carries the header `x-amicable-cloud: save-failed`, the log gets a `[cloud]` error, and `/api/health` reports `"cloud":"error"` for the next five minutes.

Sign-in uses the app's own signed cookie and Google OAuth configured in Google Cloud, **not** Supabase Auth, so Supabase's Site URL / Redirect URLs / providers settings don't apply.
