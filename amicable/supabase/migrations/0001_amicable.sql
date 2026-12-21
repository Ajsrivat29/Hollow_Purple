-- Amicable's Supabase tables (written by server/cloudSync.ts on Vercel).
-- Safe to run more than once, and safe on a project that already has these tables.
-- Apply: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run
--        (or `supabase db push` if you use the Supabase CLI).
--
-- Only the Amicable server touches these tables, with the service_role / secret key, which
-- bypasses row-level security. RLS is switched on with NO policies, and the public roles are
-- stripped of every privilege, so the public (anon) key can't read or change anything here,
-- not even through Supabase's auto-generated API. amicable_users holds password hashes.
--
-- The app's real data lives in Storage (private bucket "amicable", created by the server on first
-- save). These tables are a readable copy for the table editor, and they must exist: a missing
-- table is reported by /api/health as cloud: "error".

create table if not exists amicable_users (
  id            text primary key,
  email         text not null unique,   -- always stored lowercase by the app
  name          text not null,
  password_hash text not null,          -- scrypt$N$salt$hash, or "none$google" for Google-only accounts
  created_at    bigint not null         -- ms since 1970, like the app's SQLite
);

create table if not exists amicable_oauth_accounts (
  provider   text not null,
  subject    text not null,
  user_id    text not null references amicable_users(id) on delete cascade,
  email      text not null,
  created_at bigint not null,
  primary key (provider, subject)
);
create index if not exists amicable_oauth_user on amicable_oauth_accounts(user_id);

-- A business's setup: its row, team, tools and settings, as one JSON snapshot of the app's SQLite rows.
create table if not exists amicable_businesses (
  id         text primary key,
  slug       text not null unique,
  version    bigint not null,
  snapshot   jsonb not null,
  updated_at timestamptz not null default now()
);

-- Who belongs to which business (copied from the snapshot). No foreign key to amicable_users:
-- a team can include the built-in demo accounts.
create table if not exists amicable_memberships (
  user_id     text not null,
  business_id text not null references amicable_businesses(id) on delete cascade,
  role        text not null check (role in ('owner', 'manager', 'staff')),
  primary key (user_id, business_id)
);
create index if not exists amicable_memberships_user on amicable_memberships(user_id);

alter table amicable_users          enable row level security;
alter table amicable_oauth_accounts enable row level security;
alter table amicable_businesses     enable row level security;
alter table amicable_memberships    enable row level security;

revoke all on table amicable_users, amicable_oauth_accounts, amicable_businesses, amicable_memberships from anon, authenticated;
grant all on table amicable_users, amicable_oauth_accounts, amicable_businesses, amicable_memberships to service_role;
