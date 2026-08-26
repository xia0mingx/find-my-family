import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";
import type { EventKind } from "@/lib/types";

/**
 * Fan-out endpoint for place alerts.
 *
 * Called by a Supabase Database Webhook on INSERT into `events` — not by the
 * browser. That is the whole point: a client-triggered send could only fire
 * while some tab was open, which is exactly when the in-app feed already
 * works. Going through the database is what lets an alert reach a member whose
 * tab is closed.
 *
 * Setup is a manual console step; see CLAUDE.md.
 */

// web-push needs node crypto, so this cannot run on the edge runtime.
export const runtime = "nodejs";

const WEBHOOK_SECRET = process.env.PUSH_WEBHOOK_SECRET;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? "mailto:admin@example.com";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Prefer the service-role key. The anon key also works today only because the
// demo policies are open; once auth lands, service-role becomes required.
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

type EventRecord = {
  id: number;
  circle_id: string;
  member_id: string;
  place_id: string;
  kind: EventKind;
};

type MemberRow = {
  id: string;
  name: string;
};

type SubscriptionRow = {
  endpoint: string;
  member_id: string;
  p256dh: string;
  auth: string;
};

function configError(): string | null {
  if (!WEBHOOK_SECRET) return "PUSH_WEBHOOK_SECRET is not set.";
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return "VAPID keys are not set.";
  if (!SUPABASE_URL || !SUPABASE_KEY) return "Supabase credentials are not set.";
  return null;
}

export async function POST(request: Request) {
  const misconfigured = configError();
  if (misconfigured) {
    // 503 rather than 500: nothing is broken, the feature is just not set up.
    // Refusing while unconfigured also avoids leaving an unauthenticated
    // send endpoint exposed.
    return Response.json({ error: misconfigured }, { status: 503 });
  }

  if (request.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let record: EventRecord | undefined;
  try {
    const body = (await request.json()) as { record?: EventRecord };
    record = body.record;
  } catch {
    return Response.json({ error: "Body was not JSON." }, { status: 400 });
  }
  if (!record?.circle_id || !record.member_id || !record.place_id) {
    return Response.json({ error: "Missing event record." }, { status: 400 });
  }

  const db = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
    auth: { persistSession: false },
  });

  const [membersRes, placeRes, subsRes] = await Promise.all([
    // The whole circle, not just the member who triggered it: the id set is
    // what recipients get checked against below.
    db.from("members").select("id, name").eq("circle_id", record.circle_id),
    db.from("places").select("name").eq("id", record.place_id).maybeSingle(),
    db
      .from("push_subscriptions")
      .select("endpoint, member_id, p256dh, auth")
      .eq("circle_id", record.circle_id),
  ]);

  const members = (membersRes.data ?? []) as MemberRow[];
  const circleMemberIds = new Set(members.map((m) => m.id));
  const who = members.find((m) => m.id === record.member_id)?.name ?? "Someone";
  const where = placeRes.data?.name ?? "a place";
  const subscriptions = (subsRes.data ?? []) as SubscriptionRow[];

  // Membership is resolved through `members` rather than trusted from the
  // subscription row. A row is written from the browser under the anon key and
  // carries its own circle_id, so repointing one at somebody else's circle was
  // enough to start receiving that circle's alerts — member and place names
  // included, indefinitely, with nothing about it visible in the victim's UI.
  // The row's circle_id is now only a hint for the index scan;
  // `members.circle_id` is the answer.
  //
  // Don't notify the person who triggered it either — they know where they are.
  const recipients = subscriptions.filter(
    (s) => s.member_id !== record.member_id && circleMemberIds.has(s.member_id),
  );
  if (recipients.length === 0) {
    return Response.json({ sent: 0, skipped: subscriptions.length });
  }

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);

  const payload = JSON.stringify({
    title: record.kind === "arrive" ? `${who} arrived` : `${who} left`,
    body:
      record.kind === "arrive"
        ? `${who} arrived at ${where}.`
        : `${who} left ${where}.`,
    url: `/circle/${record.circle_id}`,
    // One notification per member+place+direction, so a flapping fence cannot
    // stack up a wall of alerts.
    tag: `${record.member_id}:${record.place_id}:${record.kind}`,
  });

  const results = await Promise.allSettled(
    recipients.map((sub) =>
      webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload,
      ),
    ),
  );

  // Expired or unsubscribed endpoints are permanent failures; drop them so the
  // table does not accumulate dead rows.
  const dead: string[] = [];
  let sent = 0;
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      sent += 1;
      return;
    }
    const status = (result.reason as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 410) dead.push(recipients[index].endpoint);
  });

  if (dead.length > 0) {
    await db.from("push_subscriptions").delete().in("endpoint", dead);
  }

  return Response.json({ sent, failed: results.length - sent, pruned: dead.length });
}
