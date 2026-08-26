# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Scaffolded on 2026-08-26 with the live-map slice working end to end. Place alerts, the history
timeline, and SOS are specified below but not built.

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
3. **Geofence evaluator** — **not built.** When it is: compare each incoming position against the
   circle's places and emit arrive/leave on a **transition**, not on every position inside the
   radius. That needs previous-state per member per place, so it is stateful, and the debouncing
   (radius hysteresis, a minimum dwell time) is what separates a usable feature from alert spam.

Schema lives in `supabase/schema.sql` — run it in the SQL editor by hand; there is no migration
tooling. `circles`, `members`, `positions` (one row per member), `position_history` (append-only,
pruned at 7 days). `places` and `events` come with the alerts slice.

Keep `positions` and `position_history` separate. The map's hot path must not get slower as history
accumulates.

Identity is a `members` row id in `localStorage`, keyed per circle (`lib/identity.ts`) — the same
browser in two circles is two members.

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
- [ ] Place alerts for named places (Home/School/Work) — needs `places`, `events`, the transition
      evaluator, and Web Push with an in-app feed fallback
- [ ] 7-day location history timeline — `position_history` and the prune function already exist; the
      UI does not
- [ ] SOS / check-in button broadcasting a position snapshot

## Setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in its SQL editor.
3. Copy `.env.local.example` to `.env.local` and fill in the URL and anon key. Both pages render a
   setup message instead of crashing when these are missing.
4. Enable `pg_cron` and schedule `prune_position_history()` (the statement is commented in the
   schema) — without it, history is never actually deleted and the 7-day promise is false.

Geolocation needs a secure context: `localhost` works, but testing from another device on the LAN
over plain HTTP will not prompt for permission.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
