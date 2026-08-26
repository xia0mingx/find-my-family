# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Scaffolded on 2026-08-26. The live map and place alerts are built; the history timeline and SOS are
specified below but not built.

Deployed at https://find-my-family.happily.workers.dev against a live Supabase project.

The geofence trigger in `supabase/schema.sql` has been **verified against the real database**:
silent adoption, no event on bare crossing, no event from an in-and-out dip inside the dwell window,
`arrive` after the dwell, `leave` on exit, and no re-entry while parked in the hysteresis band. Web
Push is the remaining unexercised path — the route runs on Workers but nothing has actually sent.

## What this is

A family location tracker: members of one "circle" appear as live pins on a shared map, get alerts
when someone arrives at or leaves a named place, and can review a short location history.

It is **browser-only** — there is no native app. This is the single most important constraint in the
project and it shapes everything:

- Location is reported via the browser Geolocation API, which only runs **while a tab is open**.
  Nobody is tracked with the site closed. Do not design features that assume continuous coverage.
- Place alerts therefore fire only for members with the site open. Gaps in the timeline are normal
  and expected; the UI should show "last seen" times, not imply live coverage that doesn't exist.
- On iOS, Web Push requires the site be installed to the home screen as a PWA. Handle its absence
  gracefully — the in-app event feed is the reliable channel, push is the enhancement.

## Stack

- **Next.js (App Router) + React + TypeScript**
- **Leaflet + react-leaflet** with OpenStreetMap tiles — chosen so there is no map API key and no
  billing setup. Do not swap in Mapbox/Google Maps without asking.
- **Supabase** — Postgres for state, Realtime for live pin updates, Postgres cron/scheduled job for
  history pruning. No custom API server.

Leaflet touches `window` and must not be server-rendered: import map components with
`next/dynamic` and `ssr: false`.

## Commands

Node is installed but **not on PATH** on this machine. Prefix any npm command:

    $env:PATH = "C:\Program Files\nodejs;$env:PATH"    # PowerShell, once per shell

    npm run dev         # dev server on :3000 (Turbopack)
    npm run build       # production build
    npm run lint        # eslint
    npm run typecheck   # tsc --noEmit

No test runner is set up yet.

`next dev` appends a `nextjs-agent-rules` block to the bottom of this file and re-adds it if
deleted. Leave it alone; commit it with your work rather than fighting it.

## Architecture

Three moving parts. Two are built:

1. **Reporter** — `hooks/useLocationReporter.ts` wraps `watchPosition` and writes to Supabase.
   Throttled to one write per 10s or 25m of movement, whichever comes first, because the callback
   fires roughly every second and each write is two rows. `positions` is authoritative;
   `position_history` is best-effort and its failure must never stall the live map.
   The hook stores only evidence (last fix, last failure) and **derives** its status — this keeps it
   clear of `react-hooks/set-state-in-effect`, which the lint config enforces as an error.
2. **Live map** — `hooks/useCircle.ts` holds members joined to their current position, updated over
   Realtime. The first fetch runs from inside the `.subscribe()` callback, not the effect body, so
   no change can land in the gap between fetching and subscribing. Reads `positions` only, never
   the history table.
3. **Geofence evaluator** — a Postgres trigger, `positions_geofence`, firing on every write to
   `positions`. It lives in the database on purpose: a client-side evaluator only sees its own
   browser, so it drops transitions whenever a tab closes mid-crossing, and every member would
   re-derive the same state independently. Do not move this into React.

   Three mechanisms keep it from spamming, and all three are load-bearing:
   - **Hysteresis** — enter at the radius, leave only past `radius * 1.2`, so a member parked on the
     boundary cannot flap.
   - **Dwell** — the new side must hold 30s before an event is emitted, which filters out GPS
     excursions and driving straight past a place.
   - **`inside` vs `announced`** in `member_place_state` — the side last *observed* versus the side
     the circle was last *told about*. Without the split, a member who dips into a fence and leaves
     before the dwell elapses emits a bare "left Home" with no arrival before it.

   First observation of a member against a place adopts their current side silently, so adding
   "Home" while sitting at home does not announce a fictional arrival.

Schema lives in `supabase/schema.sql` — run it in the SQL editor by hand; there is no migration
tooling. Every statement is idempotent, so re-running it to pick up a later slice is safe.
Tables: `circles`, `members`, `positions` (one row per member), `position_history` (append-only,
pruned at 7 days), `places`, `events`, `member_place_state`, `push_subscriptions`.

Keep `positions` and `position_history` separate. The map's hot path must not get slower as history
accumulates.

Identity is a `members` row id in `localStorage`, keyed per circle (`lib/identity.ts`) — the same
browser in two circles is two members.

### Alert delivery

Two channels, and the split is deliberate:

- **In-app feed** (`hooks/useEvents.ts`, the Activity tab) — always works, needs no permission, and
  is the channel to trust. `onNew` fires only for events arriving after the first load, so opening
  the app never replays the backlog as notifications.
- **Web Push** (`hooks/usePushSubscription.ts` + `app/api/push/route.ts` + `public/sw.js`) — the
  enhancement. It has many ways to be unavailable (no VAPID keys, no PushManager, iOS without a
  home-screen install, permission declined) and each degrades to its own message rather than a
  generic failure.

`/api/push` is called by a **Supabase database webhook on INSERT into `events`**, never by the
browser. That is the entire point: a client-triggered send could only fire while some tab was open,
which is exactly when the in-app feed already works. Going through the database is what reaches a
member whose tab is closed. The route runs on `runtime = "nodejs"` (web-push needs node crypto),
refuses to send while `PUSH_WEBHOOK_SECRET` is unset, skips the member who triggered the event, and
prunes subscriptions that return 404/410.

Recipients are resolved through `members` — a subscription's own `circle_id` is never trusted, and
`push_subscriptions(member_id, circle_id)` is a composite foreign key into `members(id, circle_id)`
so the two columns cannot disagree. The row is written from the browser under the anon key, so a
mismatch used to be enough to receive another circle's alerts, invisibly and with no tab open. This
one is worth keeping past the auth upgrade: a membership policy closes the hole, the composite key is
what keeps the row internally consistent whoever wrote it. What is *not* fixed, because `USING
(true)` still applies to the table: anyone with the anon key can read every subscription's endpoint
and keys, or delete a row and silently turn a member's alerts off.

### The heartbeat

`useLocationReporter` re-writes the last known point every 20s even when stationary. This is not
cosmetic: the dwell check only advances on a position write, so without it a member who arrives
somewhere and then sits still would never produce the second write needed to confirm the arrival.
The heartbeat deliberately skips `position_history`, which would otherwise fill with duplicates.

## Access model — read this before touching auth or RLS

There is **no login**. A member opens the circle link, types a name, and is on the map.

Be precise about how weak this is, because it is weaker than "unguessable URL" suggests. Every
request uses the public anon key, which ships to every browser, and RLS therefore cannot identify
the caller. The policies in `supabase/schema.sql` are `USING (true)`. So:

- Anyone who reads the app's JavaScript can pull the anon key and read **every circle in the
  project**, not just their own, and can write as any member.
- The circle UUID keeps a circle out of a casual visitor's way. It is not a boundary.
- Never add a circle listing, search, or enumerable/sequential circle id — that removes even the
  casual-visitor protection.
- Do not build a feature whose safety depends on member identity. There is none to depend on.

This is deliberate for a demo and **unsuitable for real family data**. Say so plainly rather than
implying the app is private. The upgrade path is invite code + Supabase magic-link auth, after which
every `USING (true)` becomes a membership check on `auth.uid()`; schema and queries are shaped so
that is a policy change, not a rewrite.

## Product rules

- **Visible pause.** Anyone can stop sharing at any time, and the circle sees that they paused. A
  paused member is shown as explicitly paused — never silently stale, never hidden. This is a
  deliberate honesty property of the product: do not add a mode that conceals non-sharing.
- **History is kept 7 days**, then hard-deleted by a scheduled job. Don't add features that need
  older data without raising the retention question first.
- Alerts land in an in-app event feed (the reliable path) and additionally as Web Push where the
  browser supports it.

## v1 scope

- [x] Live circle map
- [x] Place alerts for named places (Home/School/Work)
- [ ] 7-day location history timeline — `position_history` and the prune function already exist; the
      UI does not
- [ ] SOS / check-in button broadcasting a position snapshot

## Setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in its SQL editor.
3. Copy `.env.local.example` to `.env.local` and fill in the URL and anon key. Both pages render a
   setup message instead of crashing when these are missing.
4. Enable `pg_cron` and schedule `prune_position_history()` (the statement is commented in the
   schema) — without it, nothing is ever actually deleted and the 7-day promise is false.

Geolocation needs a secure context: `localhost` works, but testing from another device on the LAN
over plain HTTP will not prompt for permission.

### Deploying (Cloudflare Workers)

`@opennextjs/cloudflare` + `wrangler`, configured in `wrangler.jsonc` and `open-next.config.ts`.
`nodejs_compat` is mandatory: `/api/push` imports `web-push`, which needs node crypto. Verified to
load on workerd locally; the actual `sendNotification` path has not been exercised on Workers.

    npm run cf:build     # next build, then bundle the worker
    npm run cf:preview   # real workerd locally, no Cloudflare account needed
    npm run cf:deploy    # builds, then deploys

Two traps, both of which have already cost a cycle here:

1. **`opennextjs-cloudflare deploy` does not build.** It fails with "Could not find compiled Open
   Next config" if `.open-next` is absent. `cf:deploy` therefore chains build && deploy; don't
   un-chain it.
2. **A changed `NEXT_PUBLIC_*` does not invalidate the Turbopack cache.** Delete `.next` or the old
   value keeps shipping — the build reuses the cached chunk and Wrangler then says "no updated asset
   files to upload", which is accurate and looks like a successful deploy:

       rm -rf .next .open-next && npm run cf:deploy

Anything `NEXT_PUBLIC_*` is compiled into public client JS, so only publishable values belong there.
Gitignoring `.env` protects the file, not the value — the prefix decides what gets published. Server
secrets go through `wrangler secret put` and must never land in `wrangler.jsonc`, which is committed.

This repo has a local `.env` (not `.env.local`) holding the real Supabase values — `next dev` and
`wrangler dev` both load it. It is gitignored and has never been committed; keep it that way.

### Optional: Web Push

Skip all of this and the Activity feed still works.

1. `npm run vapid` and paste the four lines into `.env.local`.
2. Set `PUSH_WEBHOOK_SECRET` to any long random string.
3. The app must be reachable from Supabase — a deployed URL, or a tunnel for local testing.
   `localhost` will not work, since the webhook is an outbound call *from* Supabase.
4. In Supabase: Database → Webhooks → create a webhook on `public.events`, event `INSERT`, type HTTP
   POST to `https://YOUR-HOST/api/push`, with header `x-webhook-secret` set to the same value.

Testing on iPhone additionally requires adding the site to the home screen — Safari only grants push
to installed sites, which the UI says explicitly rather than reporting "unsupported".

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
