"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { distanceMeters } from "@/lib/geo";

/**
 * Reports this browser's position for `memberId` while the tab is open.
 *
 * Browser-only tracking is the project's defining constraint: watchPosition
 * stops when the tab closes, so there is no coverage in the background. See
 * CLAUDE.md before building anything that assumes otherwise.
 *
 * Writes are throttled — the geolocation callback can fire every second or so,
 * and each write is two rows (current + history).
 */

const MIN_WRITE_INTERVAL_MS = 10_000;
const MIN_MOVE_METERS = 25;

export type ReporterStatus =
  | "idle"
  | "paused"
  | "unsupported"
  | "prompting"
  | "reporting"
  | "denied"
  | "error";

type Failure = { kind: "denied" | "error"; message: string };

const hasGeolocation = () =>
  typeof navigator !== "undefined" && "geolocation" in navigator;

export function useLocationReporter(opts: {
  circleId: string;
  memberId: string | null;
  paused: boolean;
}) {
  const { circleId, memberId, paused } = opts;

  // Only evidence is stored; the status below is derived from it, so nothing
  // here has to be reset when the watch restarts.
  const [failure, setFailure] = useState<Failure | null>(null);
  const [lastWriteAt, setLastWriteAt] = useState<number | null>(null);
  const [hasFix, setHasFix] = useState(false);

  // Throttle state lives in refs so it survives re-renders without
  // re-subscribing the watch.
  const lastWritten = useRef<{ at: number; lat: number; lng: number } | null>(null);
  const inFlight = useRef(false);

  const supported = hasGeolocation();
  const active = Boolean(memberId) && !paused && supported;

  useEffect(() => {
    if (!memberId || paused || !hasGeolocation()) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setHasFix(true);
        setFailure(null);

        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const now = Date.now();
        const prev = lastWritten.current;

        if (prev) {
          const stale = now - prev.at >= MIN_WRITE_INTERVAL_MS;
          const moved = distanceMeters(prev, point) >= MIN_MOVE_METERS;
          if (!stale && !moved) return;
        }
        if (inFlight.current) return;

        inFlight.current = true;
        const row = {
          member_id: memberId,
          circle_id: circleId,
          lat: point.lat,
          lng: point.lng,
          accuracy: pos.coords.accuracy ?? null,
        };

        void (async () => {
          try {
            const current = await supabase
              .from("positions")
              .upsert({ ...row, updated_at: new Date(now).toISOString() });
            if (current.error) throw new Error(current.error.message);

            // History is best-effort: a failure here must not stop the live map.
            await supabase.from("position_history").insert(row);

            lastWritten.current = { at: now, ...point };
            setLastWriteAt(now);
          } catch (err) {
            setFailure({
              kind: "error",
              message:
                err instanceof Error ? err.message : "Could not save location.",
            });
          } finally {
            inFlight.current = false;
          }
        })();
      },
      (err) => {
        setFailure(
          err.code === err.PERMISSION_DENIED
            ? {
                kind: "denied",
                message: "Location permission was denied for this site.",
              }
            : {
                kind: "error",
                message:
                  err.message || "Could not read this device's location.",
              },
        );
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [circleId, memberId, paused]);

  const status: ReporterStatus = !memberId
    ? "idle"
    : paused
      ? "paused"
      : !supported
        ? "unsupported"
        : failure
          ? failure.kind
          : hasFix
            ? "reporting"
            : "prompting";

  const message = !supported && memberId
    ? "This browser has no Geolocation API."
    : active && failure
      ? failure.message
      : null;

  return { status, message, lastWriteAt };
}
