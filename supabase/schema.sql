-- Find My Family — schema for the live-map slice.
-- Paste into the Supabase SQL editor and run.
--
-- Tables here cover the live map only. `places` and `events` arrive with the
-- place-alerts slice; see CLAUDE.md for the intended order.

-- ---------------------------------------------------------------------------
-- ACCESS MODEL — read before changing any policy below.
--
-- There is no login. A circle is addressed by an unguessable UUID in the URL,
-- and every request comes from the browser using the public anon key.
--
-- That means RLS cannot identify the caller: the policies below are open to
-- anon. A holder of the anon key (which ships to every browser) can read rows
-- for circles they were never given, and can write as any member. The circle
-- UUID keeps a circle out of the way of a casual visitor; it is NOT a
-- boundary that resists someone reading the app's own JavaScript.
--
-- This is deliberate for a demo and unsuitable for real family data. The fix
-- is Supabase magic-link auth, after which every USING (true) below becomes a
-- membership check against auth.uid(). Schema is shaped so that swap is a
-- policy change, not a rewrite.
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto";

create table if not exists circles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'My family',
  created_at  timestamptz not null default now()
);

create table if not exists members (
  id              uuid primary key default gen_random_uuid(),
  circle_id       uuid not null references circles(id) on delete cascade,
  name            text not null,
  color           text not null default '#2563eb',
  sharing_paused  boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists members_circle_idx on members(circle_id);

-- Current position: exactly one row per member, updated in place.
-- Kept separate from history so the map's hot path does not slow down as
-- history grows.
create table if not exists positions (
  member_id   uuid primary key references members(id) on delete cascade,
  circle_id   uuid not null references circles(id) on delete cascade,
  lat         double precision not null,
  lng         double precision not null,
  accuracy    double precision,
  updated_at  timestamptz not null default now()
);
create index if not exists positions_circle_idx on positions(circle_id);

-- Append-only trail, pruned to 7 days.
create table if not exists position_history (
  id           bigserial primary key,
  member_id    uuid not null references members(id) on delete cascade,
  circle_id    uuid not null references circles(id) on delete cascade,
  lat          double precision not null,
  lng          double precision not null,
  accuracy     double precision,
  recorded_at  timestamptz not null default now()
);
create index if not exists history_member_time_idx
  on position_history(member_id, recorded_at desc);

-- ---------------------------------------------------------------------------
-- Retention: 7 days, hard delete.
-- ---------------------------------------------------------------------------
create or replace function prune_position_history()
returns void
language sql
as $$
  delete from position_history where recorded_at < now() - interval '7 days';
$$;

-- Schedule it (Database -> Extensions -> enable pg_cron first):
--   select cron.schedule('prune-history', '0 3 * * *',
--                        $$select prune_position_history()$$);

-- ---------------------------------------------------------------------------
-- Policies. See the ACCESS MODEL note above — these are open by design.
-- ---------------------------------------------------------------------------
alter table circles          enable row level security;
alter table members          enable row level security;
alter table positions        enable row level security;
alter table position_history enable row level security;

drop policy if exists demo_open on circles;
drop policy if exists demo_open on members;
drop policy if exists demo_open on positions;
drop policy if exists demo_open on position_history;

create policy demo_open on circles          for all using (true) with check (true);
create policy demo_open on members          for all using (true) with check (true);
create policy demo_open on positions        for all using (true) with check (true);
create policy demo_open on position_history for all using (true) with check (true);

-- Realtime for the live map: the client subscribes to positions and members.
alter publication supabase_realtime add table positions;
alter publication supabase_realtime add table members;
