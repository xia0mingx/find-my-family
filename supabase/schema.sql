-- Find My Family — full schema.
-- Paste into the Supabase SQL editor and run. Safe to re-run: every statement
-- is idempotent, so applying a later slice does not require a reset.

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

-- ===========================================================================
-- Core: circles, members, positions
-- ===========================================================================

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

-- `color` is rendered in every member's browser, so constrain it to a hex
-- literal at the source. The client also builds pins via DOM APIs rather than
-- HTML strings — this is defence in depth, and it survives the auth upgrade.
do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'members_color_is_hex' and conrelid = 'members'::regclass
  ) then
    alter table members add constraint members_color_is_hex
      check (color ~ '^#[0-9a-fA-F]{6}$');
  end if;
end $do$;

-- Target for the composite FK on push_subscriptions below: lets a referencing
-- row assert "this member belongs to this circle", not just "this member
-- exists". Redundant as a uniqueness rule (id alone is the PK) but required
-- for the pair to be referenceable.
do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'members_id_circle_key' and conrelid = 'members'::regclass
  ) then
    alter table members add constraint members_id_circle_key unique (id, circle_id);
  end if;
end $do$;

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

-- `updated_at` is stamped server-side on every write. The client must not
-- supply it: freshness ("last seen 2 min ago") would then depend on the
-- reporting device's clock — a phone running fast renders as "just now"
-- forever, and a retried write could move the timestamp backwards.
create or replace function fmf_touch_updated_at()
returns trigger
language plpgsql
as $fn$
begin
  NEW.updated_at := now();
  return NEW;
end;
$fn$;

drop trigger if exists positions_touch_updated_at on positions;
create trigger positions_touch_updated_at
  before insert or update on positions
  for each row execute function fmf_touch_updated_at();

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

-- ===========================================================================
-- Place alerts: places, events, and the geofence evaluator
-- ===========================================================================

create table if not exists places (
  id         uuid primary key default gen_random_uuid(),
  circle_id  uuid not null references circles(id) on delete cascade,
  name       text not null,
  lat        double precision not null,
  lng        double precision not null,
  radius_m   integer not null default 150 check (radius_m between 50 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists places_circle_idx on places(circle_id);

create table if not exists events (
  id          bigserial primary key,
  circle_id   uuid not null references circles(id) on delete cascade,
  member_id   uuid not null references members(id) on delete cascade,
  place_id    uuid not null references places(id) on delete cascade,
  kind        text not null check (kind in ('arrive', 'leave')),
  occurred_at timestamptz not null default now()
);
create index if not exists events_circle_time_idx
  on events(circle_id, occurred_at desc);

-- Per-member, per-place memory. A geofence alert is a *transition*, so the
-- evaluator needs to know which side of the boundary the member was last on.
--
-- Two separate facts, and the distinction matters:
--   `inside`    the side most recently observed, with `since` as its clock.
--               This is what the dwell time is measured against.
--   `announced` the side the circle was last actually told about.
--
-- Keeping them apart is what stops a member who dips into a fence and leaves
-- again before the dwell elapses from emitting a bare "left Home" that no
-- "arrived at Home" ever preceded.
create table if not exists member_place_state (
  member_id  uuid not null references members(id) on delete cascade,
  place_id   uuid not null references places(id) on delete cascade,
  circle_id  uuid not null references circles(id) on delete cascade,
  inside     boolean not null,
  since      timestamptz not null default now(),
  announced  boolean not null,
  primary key (member_id, place_id)
);

-- Metres between two WGS84 points. Hand-rolled haversine rather than PostGIS,
-- so the schema needs no extension beyond pgcrypto.
create or replace function fmf_distance_m(
  lat1 double precision, lng1 double precision,
  lat2 double precision, lng2 double precision
) returns double precision
language sql
immutable
as $fn$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) *
    power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$fn$;

-- Tuning for the evaluator below.
--   ENTER at the stated radius, LEAVE only past radius * HYSTERESIS, so a
--   member parked on the boundary does not flap between arrive and leave.
--   DWELL is how long the new side must hold before an event is emitted, which
--   filters out a GPS excursion or driving straight past a place.
create or replace function fmf_geofence_hysteresis() returns double precision
  language sql immutable as $fn$ select 1.2::double precision $fn$;
create or replace function fmf_geofence_dwell() returns interval
  language sql immutable as $fn$ select interval '30 seconds' $fn$;

create or replace function fmf_evaluate_geofences()
returns trigger
language plpgsql
as $fn$
declare
  place      record;
  state      record;
  distance_m double precision;
  inside_now boolean;
begin
  for place in
    select * from places where circle_id = NEW.circle_id
  loop
    distance_m := fmf_distance_m(NEW.lat, NEW.lng, place.lat, place.lng);

    select * into state
      from member_place_state
     where member_id = NEW.member_id and place_id = place.id;

    if not found then
      -- First time this member is measured against this place: adopt whichever
      -- side they are on, silently — `announced` starts equal to `inside`.
      -- Otherwise adding a "Home" place while sitting at home would announce an
      -- arrival that never happened.
      inside_now := distance_m <= place.radius_m;
      -- Two overlapping position writes for one member (two tabs, or the
      -- heartbeat racing a watch write) can both reach this branch; without
      -- conflict handling the loser's unique violation would fail the whole
      -- position upsert. Whichever writer won has already adopted the current
      -- side silently, which is exactly the intent — so do nothing.
      insert into member_place_state
        (member_id, place_id, circle_id, inside, announced)
      values (NEW.member_id, place.id, NEW.circle_id, inside_now, inside_now)
      on conflict (member_id, place_id) do nothing;
      continue;
    end if;

    if state.inside then
      inside_now := distance_m <= place.radius_m * fmf_geofence_hysteresis();
    else
      inside_now := distance_m <= place.radius_m;
    end if;

    if inside_now <> state.inside then
      -- Observed side changed: restart the dwell clock. No event yet, and
      -- `announced` is deliberately untouched.
      update member_place_state
         set inside = inside_now, since = now()
       where member_id = NEW.member_id and place_id = place.id;

    elsif inside_now <> state.announced
          and now() - state.since >= fmf_geofence_dwell() then
      -- The side has both changed from what the circle knows and held long
      -- enough to be real.
      update member_place_state
         set announced = inside_now
       where member_id = NEW.member_id and place_id = place.id;

      insert into events (circle_id, member_id, place_id, kind)
      values (
        NEW.circle_id, NEW.member_id, place.id,
        case when inside_now then 'arrive' else 'leave' end
      );
    end if;
  end loop;

  return NEW;
end;
$fn$;

-- Fires on every position write, including the reporter's stationary heartbeat
-- — without that heartbeat a member who arrives and then stops moving would
-- never produce the second write needed to confirm the dwell.
drop trigger if exists positions_geofence on positions;
create trigger positions_geofence
  after insert or update on positions
  for each row execute function fmf_evaluate_geofences();

-- ===========================================================================
-- Web Push subscriptions
-- ===========================================================================

create table if not exists push_subscriptions (
  endpoint   text primary key,
  circle_id  uuid not null references circles(id) on delete cascade,
  member_id  uuid not null references members(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_circle_idx on push_subscriptions(circle_id);

-- Tie member_id and circle_id together. The row is written from the browser,
-- and the single-column FKs only require that each id exists somewhere — a
-- forged row could pair its own member with someone else's circle_id and
-- receive that circle's alerts. The composite FK makes the mismatch
-- unrepresentable, whoever writes the row. (/api/push also re-checks
-- membership; this is the schema-side half.)
do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'push_subscriptions_member_circle_fkey'
       and conrelid = 'push_subscriptions'::regclass
  ) then
    alter table push_subscriptions
      add constraint push_subscriptions_member_circle_fkey
      foreign key (member_id, circle_id)
      references members(id, circle_id) on delete cascade;
  end if;
end $do$;

-- ===========================================================================
-- Retention: 7 days, hard delete.
-- ===========================================================================
create or replace function prune_position_history()
returns void
language sql
as $fn$
  delete from position_history where recorded_at < now() - interval '7 days';
  delete from events where occurred_at < now() - interval '7 days';
$fn$;

-- Schedule it (Database -> Extensions -> enable pg_cron first):
--   select cron.schedule('prune-history', '0 3 * * *',
--                        $$select prune_position_history()$$);

-- ===========================================================================
-- Policies. See the ACCESS MODEL note at the top — these are open by design.
-- ===========================================================================
do $do$
declare t text;
begin
  foreach t in array array[
    'circles', 'members', 'positions', 'position_history',
    'places', 'events', 'member_place_state', 'push_subscriptions'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists demo_open on %I', t);
    execute format(
      'create policy demo_open on %I for all using (true) with check (true)', t);
  end loop;
end $do$;

-- ===========================================================================
-- Realtime. Guarded so re-running the file does not error.
-- ===========================================================================
do $do$
declare t text;
begin
  foreach t in array array['positions', 'members', 'places', 'events']
  loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $do$;
