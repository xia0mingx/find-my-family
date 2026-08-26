"use client";

import { formatAgo } from "@/lib/geo";
import type { CircleEvent } from "@/lib/types";
import type { PushState } from "@/hooks/usePushSubscription";

function pushCopy(state: PushState): { label: string; hint: string } | null {
  switch (state) {
    case "on":
      return { label: "Turn off push alerts", hint: "Push alerts are on." };
    case "off":
      return {
        label: "Turn on push alerts",
        hint: "Get notified even when this tab is closed.",
      };
    case "working":
      return { label: "Working…", hint: "" };
    case "denied":
      return {
        label: "",
        hint: "Notifications are blocked for this site in your browser settings.",
      };
    case "needs-install":
      return {
        label: "",
        hint: "On iPhone, add this site to your home screen first — Safari only allows push for installed sites.",
      };
    case "unsupported":
      return { label: "", hint: "This browser cannot receive push alerts." };
    case "unconfigured":
      return null;
    default:
      return null;
  }
}

export default function EventFeed({
  events,
  pushState,
  pushError,
  onEnablePush,
  onDisablePush,
}: {
  events: CircleEvent[];
  pushState: PushState;
  pushError: string | null;
  onEnablePush: () => void;
  onDisablePush: () => void;
}) {
  const push = pushCopy(pushState);

  return (
    <div className="stack-lg">
      {push ? (
        <div className="push-box">
          <p className="muted small">{push.hint}</p>
          {push.label ? (
            <button
              type="button"
              className="secondary"
              disabled={pushState === "working"}
              onClick={pushState === "on" ? onDisablePush : onEnablePush}
            >
              {push.label}
            </button>
          ) : null}
          {pushError ? <p className="error small">{pushError}</p> : null}
        </div>
      ) : null}

      {events.length === 0 ? (
        <p className="muted small">
          Nothing yet. Arrivals and departures at your places show up here.
        </p>
      ) : (
        <ul className="plain-list">
          {events.map((event) => (
            <li key={event.id} className="event-row">
              <span
                className={`event-dot ${event.kind}`}
                style={{ background: event.member?.color ?? "var(--muted)" }}
                aria-hidden
              />
              <span className="member-text">
                <span className="member-name">
                  {event.member?.name ?? "Someone"}{" "}
                  <span className="event-verb">
                    {event.kind === "arrive" ? "arrived at" : "left"}
                  </span>{" "}
                  {event.place?.name ?? "a place"}
                </span>
                <span className="member-sub">{formatAgo(event.occurred_at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
