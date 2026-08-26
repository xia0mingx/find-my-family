/**
 * Seeds a demo circle in Singapore: five family members, three places, current
 * positions, a short movement trail, and a few past alerts.
 *
 *   node scripts/seed-demo.mjs            # create the demo circle
 *   node scripts/seed-demo.mjs --reset    # delete previous demo circles first
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY from .env or .env.local. Writes
 * only to a circle named exactly DEMO_NAME, so --reset cannot touch real data.
 */
import { readFileSync, existsSync } from "node:fs";

const DEMO_NAME = "Tan Family (demo)";

function loadEnv() {
  const file = [".env.local", ".env"].find((f) => existsSync(f));
  if (!file) throw new Error("No .env.local or .env found.");
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
      }),
  );
}

const env = loadEnv();
const BASE = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!BASE || !KEY) throw new Error("Supabase URL or anon key missing.");

const HEADERS = {
  apikey: KEY,
  Authorization: `Bearer ${KEY}`,
  "Content-Type": "application/json",
};

async function rq(method, path, body, prefer) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, {
    method,
    headers: prefer ? { ...HEADERS, Prefer: prefer } : HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const insert = (t, rows) => rq("POST", t, rows, "return=representation");
const upsert = (t, rows) =>
  rq("POST", t, rows, "return=representation,resolution=merge-duplicates");

// --- Singapore ---------------------------------------------------------------

const HOME = { lat: 1.3343, lng: 103.8563 }; // Toa Payoh
const SCHOOL = { lat: 1.3527, lng: 103.9403 }; // Tampines
const WORK = { lat: 1.2841, lng: 103.8511 }; // Raffles Place

const FAMILY = [
  {
    name: "Wei Ming",
    color: "#2563eb",
    // At the office in the CBD.
    at: { lat: 1.2839, lng: 103.8515 },
    accuracy: 18,
    // Walked up from Raffles Place MRT.
    trail: [
      { lat: 1.3341, lng: 103.856 },
      { lat: 1.3208, lng: 103.8501 },
      { lat: 1.3005, lng: 103.8489 },
      { lat: 1.2846, lng: 103.8521 },
    ],
  },
  {
    name: "Siew Ling",
    color: "#db2777",
    // Shopping on Orchard Road.
    at: { lat: 1.304, lng: 103.8318 },
    accuracy: 24,
    trail: [
      { lat: 1.3339, lng: 103.8566 },
      { lat: 1.3187, lng: 103.8442 },
      { lat: 1.3044, lng: 103.8321 },
    ],
  },
  {
    name: "Jia Hui",
    color: "#059669",
    // On campus at NUS Kent Ridge.
    at: { lat: 1.2966, lng: 103.7764 },
    accuracy: 30,
    trail: [
      { lat: 1.3344, lng: 103.8559 },
      { lat: 1.3155, lng: 103.8103 },
      { lat: 1.2971, lng: 103.7771 },
    ],
  },
  {
    name: "Zhi Hao",
    color: "#d97706",
    // Just inside the school fence.
    at: { lat: 1.3529, lng: 103.9399 },
    accuracy: 15,
    trail: [
      { lat: 1.3342, lng: 103.8561 },
      { lat: 1.3448, lng: 103.9012 },
      { lat: 1.3531, lng: 103.9396 },
    ],
  },
  {
    name: "Ah Ma",
    color: "#7c3aed",
    // Home, and has paused sharing — demonstrates the visible-pause rule.
    at: { lat: 1.3345, lng: 103.8567 },
    accuracy: 40,
    paused: true,
    trail: [{ lat: 1.3345, lng: 103.8567 }],
  },
];

const PLACES = [
  { name: "Home", ...HOME, radius_m: 150 },
  { name: "School", ...SCHOOL, radius_m: 200 },
  { name: "Work", ...WORK, radius_m: 250 },
];

const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();

// --- seed --------------------------------------------------------------------

if (process.argv.includes("--reset")) {
  const existing = await rq(
    "GET",
    `circles?name=eq.${encodeURIComponent(DEMO_NAME)}&select=id`,
  );
  for (const c of existing) {
    await rq("DELETE", `circles?id=eq.${c.id}`);
  }
  if (existing.length) console.log(`removed ${existing.length} previous demo circle(s)`);
}

const [circle] = await insert("circles", { name: DEMO_NAME });
console.log(`circle: ${circle.id}`);

const members = await insert(
  "members",
  FAMILY.map((f) => ({
    circle_id: circle.id,
    name: f.name,
    color: f.color,
    sharing_paused: Boolean(f.paused),
  })),
);

const places = await insert(
  "places",
  PLACES.map((p) => ({ circle_id: circle.id, ...p })),
);
const placeId = Object.fromEntries(places.map((p) => [p.name, p.id]));

// Current positions. Each write fires the geofence trigger, which adopts the
// member's current side of every fence silently — so seeding produces no
// bogus arrival events.
await upsert(
  "positions",
  members.map((m, i) => ({
    member_id: m.id,
    circle_id: circle.id,
    lat: FAMILY[i].at.lat,
    lng: FAMILY[i].at.lng,
    accuracy: FAMILY[i].accuracy,
    updated_at: minutesAgo(FAMILY[i].paused ? 47 : 1 + i),
  })),
);

// A short trail each, so the history timeline has something to draw when it
// gets built.
const history = [];
members.forEach((m, i) => {
  const trail = FAMILY[i].trail;
  trail.forEach((point, t) => {
    history.push({
      member_id: m.id,
      circle_id: circle.id,
      lat: point.lat,
      lng: point.lng,
      accuracy: FAMILY[i].accuracy,
      recorded_at: minutesAgo(180 - t * (170 / Math.max(trail.length, 1))),
    });
  });
});
await insert("position_history", history);

// A plausible morning of alerts. Inserted directly rather than driven through
// the trigger, which would need a real 30s dwell per transition.
const byName = Object.fromEntries(members.map((m) => [m.name, m.id]));
await insert("events", [
  { circle_id: circle.id, member_id: byName["Wei Ming"], place_id: placeId.Home, kind: "leave", occurred_at: minutesAgo(172) },
  { circle_id: circle.id, member_id: byName["Zhi Hao"], place_id: placeId.Home, kind: "leave", occurred_at: minutesAgo(168) },
  { circle_id: circle.id, member_id: byName["Jia Hui"], place_id: placeId.Home, kind: "leave", occurred_at: minutesAgo(160) },
  { circle_id: circle.id, member_id: byName["Zhi Hao"], place_id: placeId.School, kind: "arrive", occurred_at: minutesAgo(141) },
  { circle_id: circle.id, member_id: byName["Wei Ming"], place_id: placeId.Work, kind: "arrive", occurred_at: minutesAgo(128) },
  { circle_id: circle.id, member_id: byName["Siew Ling"], place_id: placeId.Home, kind: "leave", occurred_at: minutesAgo(64) },
]);

console.log(`members: ${members.map((m) => m.name).join(", ")}`);
console.log(`places:  ${places.map((p) => p.name).join(", ")}`);
console.log(`history: ${history.length} points, events: 6`);
console.log(`\nhttps://find-my-family.happily.workers.dev/circle/${circle.id}`);
