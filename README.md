# Find My Family

A shared live map for one family circle. Everyone who joins shows up as a pin, you can name places
like Home or School, and the circle gets an alert when somebody arrives or leaves.

Runs entirely in the browser — there is no app to install.

```
Next.js 16 · React 19 · Leaflet + OpenStreetMap · Supabase (Postgres + Realtime)
```

> [!WARNING]
> **This is a demo, not a product.** There is no login, and every request uses Supabase's public
> anon key, so anyone who reads the site's JavaScript can read every circle in the project and write
> as any member. Don't put a real family's whereabouts in it. [Access model](#access-model) explains
> what would need to change.

---

## What it does

- **Live map** — every member as a pin, with last-seen time and GPS accuracy.
- **Place alerts** — name a place, pick a radius, and the circle is told when someone arrives or
  leaves. Debounced so it doesn't spam (see [Place alerts](#place-alerts)).
- **Activity feed** — the reliable alert channel, live for everyone in the circle.
- **Web Push** — optional, reaches you with the tab closed.
- **Visible pause** — anyone can stop sharing, and the circle sees *that* they paused rather than
  watching them silently go stale.

Not built yet: the 7-day history timeline (the data is being collected and pruned, the UI isn't
written) and an SOS / check-in button.

## The one constraint that shapes everything

Location comes from the browser's Geolocation API, which **only runs while a tab is open**. Nobody is
tracked with the site closed.

Consequences, stated plainly rather than papered over:

- Gaps in the record are normal. The UI shows "last seen 12 min ago", never a false claim of live
  coverage.
- Place alerts fire only for members who have the site open. Someone who arrives home with the tab
  closed generates no alert.
- On iPhone, Web Push works only if the site is added to the home screen — Safari grants push to
  installed sites only. The app says so specifically instead of reporting "unsupported".

If you need real background tracking, you need a native app. That is a different project.

## Getting started

You need Node 20+ and a free Supabase project.

```bash
git clone https://github.com/xia0mingx/find-my-family.git
cd find-my-family
npm install
```

1. Run [`supabase/schema.sql`](supabase/schema.sql) in your project's SQL editor. It is idempotent,
   so re-running it later is safe.
2. Copy the env file and fill in the two required values from **Project Settings → API**:

   ```bash
   cp .env.local.example .env.local
   ```

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR-ANON-KEY
   ```

   Without these the app renders a setup message rather than crashing.

3. In Supabase, enable `pg_cron` and schedule the pruner — the statement is commented at the bottom
   of the schema. **Without it nothing is ever deleted** and the 7-day retention promise is false.

```bash
npm run dev      # http://localhost:3000
```

Create a circle, then open its link in a second browser window and join under another name. Both
pins appear on the map.

Or seed a populated circle to look at instead:

```bash
npm run seed              # prints the circle URL
npm run seed -- --reset   # remove previous demo circles first
```

`--reset` only deletes circles named exactly `Tan Family (demo)`, so it cannot touch real data.
Note that opening a circle link asks for your name before showing the map — that's the join gate, and
it means viewing the demo adds you as a member.

Geolocation needs a secure context. `localhost` counts; another device on your LAN over plain HTTP
does not, and won't even prompt for permission.

### Scripts

| | |
|---|---|
| `npm run dev` | Dev server on :3000 |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run vapid` | Generate a VAPID keypair for Web Push |
| `npm run seed` | Seed a demo circle (five members in Singapore, three places, trails, past alerts) |

### Optional: Web Push

Skip this entirely and the Activity feed still works — push is the enhancement, not the channel to
trust.

1. `npm run vapid`, paste the four lines into `.env.local`.
2. Set `PUSH_WEBHOOK_SECRET` to any long random string.
3. Deploy, or expose the dev server through a tunnel. The webhook is an outbound call **from**
   Supabase, so `localhost` cannot work.
4. Supabase → **Database → Webhooks** → new webhook on `public.events`, event `INSERT`, HTTP POST to
   `https://YOUR-HOST/api/push`, with header `x-webhook-secret` set to the same string.

`/api/push` is called by that webhook, never by the browser — deliberately. A browser-triggered send
could only fire while some tab was open, which is exactly when the in-app feed already works. Going
through the database is what reaches a member whose tab is closed.

## Deploying to Cloudflare Workers

Runs on Workers via [`@opennextjs/cloudflare`](https://github.com/opennextjs/opennextjs-cloudflare).
`nodejs_compat` is required — `/api/push` uses `web-push`, which needs node crypto.

```bash
npx wrangler login          # once
npm run cf:preview         # optional: run the real workerd locally
npm run cf:deploy          # builds, then deploys
```

> [!IMPORTANT]
> **Changing a `NEXT_PUBLIC_*` value requires deleting `.next` first.**
>
> ```bash
> rm -rf .next .open-next && npm run cf:deploy
> ```
>
> These values are inlined into client JavaScript at build time, and the Turbopack cache does **not**
> treat an env change as a reason to rebuild an already-built chunk. Skip the delete and the new
> value silently doesn't ship: the build reuses the old chunk, and Wrangler correctly reports "no
> updated asset files to upload" because the build genuinely produced none. The deploy succeeds and
> the site keeps the previous value. This bit us with a Supabase key — see below.

> [!CAUTION]
> Anything named `NEXT_PUBLIC_*` is compiled into publicly served JavaScript. Only ever put values
> there that are safe to publish — a Supabase **anon/publishable** key is designed for this; a
> `service_role` key or an `sbp_` personal access token is not. Gitignoring `.env` protects the file,
> not the value: the prefix is what decides whether it gets published.

Server-only secrets are the opposite — set those with `wrangler secret put` and never in
`wrangler.jsonc`, which is committed.

```bash
npx wrangler secret put PUSH_WEBHOOK_SECRET
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_SUBJECT
npx wrangler secret list          # confirm nothing unexpected got uploaded
```

Deploying makes the [access model](#access-model) matter a great deal more than it does on
`localhost`. A public URL plus `USING (true)` policies means anyone who finds the site can read
every circle in the project. Put a real Supabase project behind this only once you've added auth.

## How it works

Three moving parts:

**Reporter** (`hooks/useLocationReporter.ts`) wraps `watchPosition` and writes to Supabase, throttled
to one write per 10s or 25m of movement — the callback fires about every second and each write is two
rows. It also heartbeats every 20s while stationary, which is not cosmetic: the dwell check below
only advances on a position write, so without it someone who arrives somewhere and stops moving would
never produce the second write that confirms their arrival.

**Live map** (`hooks/useCircle.ts`) holds members joined to their current position over Supabase
Realtime. It reads `positions` — one row per member — never the history table, so the map's hot path
doesn't slow down as trails accumulate. The first fetch runs inside the `.subscribe()` callback so
nothing can land in the gap between fetching and subscribing.

**Geofence evaluator** — a Postgres trigger. See below.

### Place alerts

The evaluator lives in the database, as a trigger on `positions`, not in React. A client-side
evaluator only ever sees its own browser: it drops transitions whenever a tab closes mid-crossing,
and every member would independently re-derive the same state.

An alert is a *transition*, and three mechanisms stop it becoming spam:

| Mechanism | What it prevents |
| --- | --- |
| **Hysteresis** — enter at the radius, leave only past `radius × 1.2` | A member parked on the boundary flapping between arrive and leave |
| **Dwell** — the new side must hold for 30s | GPS excursions, and driving straight past a place |
| **`inside` vs `announced`** — the side last *observed* versus the side the circle was last *told about* | A bare "left Home" that no arrival ever preceded, when someone dips into a fence and leaves before the dwell elapses |

The first time a member is measured against a place, the evaluator adopts whichever side they're on
silently — otherwise adding "Home" while sitting at home would announce an arrival that never
happened.

### Access model

There is no login. You open a circle's link, type a name, and you're on the map.

That URL contains an unguessable UUID, and it is the *only* thing standing between a stranger and the
circle — but it's weaker than that sounds. Every request uses the public anon key, which ships to
every browser, so RLS cannot identify the caller and the policies are all `USING (true)`. Anyone who
reads the client JavaScript can pull that key and reach **every circle in the project**, not just
their own, and write as any member.

That's a deliberate trade for a demo. The upgrade path is invite code + Supabase magic-link auth,
after which every `USING (true)` becomes a membership check against `auth.uid()`. The schema and
queries are shaped so that's a policy change rather than a rewrite.

One thing inside that model was worse than the rest and is fixed: a push subscription carried its own
`circle_id`, and pointing it at someone else's circle used to deliver that circle's alerts to your
phone — with no tab open, indefinitely, and with nothing to see in the victim's app. `/api/push` now
resolves recipients through `members`, and `(member_id, circle_id)` is a composite foreign key so the
pair cannot disagree. The rest of the table is still as open as everything else: with the anon key you
can read any subscription's endpoint and keys, or delete a row and quietly turn someone's alerts off.

### Privacy choices

- **7-day retention.** Location history is hard-deleted after a week, by the scheduled pruner.
- **Visible pause.** Pausing flips a shared flag, so the circle sees that you paused and your last
  known spot. There is deliberately no mode that hides non-sharing — a tracker whose subjects can't
  tell whether they're being watched is a worse thing than one where pausing is honest.
- **Everyone in a circle is a peer.** There are no admins, no one-way watching, and nobody can see a
  member who isn't also visible to them.

## Status

The live map and place alerts work. The history timeline and SOS button aren't built.

The geofence trigger has been **verified against a live Postgres instance**: silent adoption on first
observation, no event on crossing, no event from a dip in-and-out inside the dwell window, `arrive`
after the dwell holds, `leave` on the way back out, and no spurious re-entry while sitting in the
150–180 m hysteresis band.

Web Push is the one path still unexercised end to end. `/api/push` imports and runs on Workers, but
no notification has actually been sent — that needs VAPID keys and the Supabase webhook wired up.

[`CLAUDE.md`](CLAUDE.md) holds the working notes for anyone — human or agent — picking this up.

## License

MIT
