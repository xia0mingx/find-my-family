"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { distanceMeters } from "@/lib/geo";
import type { LatLng } from "@/lib/types";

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

/**
 * A stationary member still needs to write, for two reasons: the geofence
 * dwell check in Postgres only advances on a position write, and "last seen"
 * would otherwise decay while someone sits still. The heartbeat re-writes the
 * last known point and deliberately skips `position_history`, which would
 * otherwise fill with duplicate rows.
 */
const HEARTBEAT_MS = 20_000;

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
  const [lastPoint, setLastPoint] = useState<LatLng | null>(null);

  // Throttle state lives in refs so it survives re-renders without
  // re-subscribing the watch.
  const lastWritten = useRef<{ at: number; lat: number; lng: number } | null>(null);
  // Failures throttle too: `lastWritten` only advances on success, so without
  // this a failing backend (offline, paused project, bad key) would be retried
  // on every geolocation callback — roughly once a second.
  const lastFailedAt = useRef<number | null>(null);
  const latest = useRef<{ point: LatLng; accuracy: number | null } | null>(null);
  const inFlight = useRef(false);

  const supported = hasGeolocation();
  const active = Boolean(memberId) && !paused && supported;

  /** Single writer for both the watch callback and the heartbeat. */
  const write = useCallback(
    async (
      point: LatLng,
      accuracy: number | null,
      at: number,
      opts_: { history: boolean },
    ) => {
      if (!memberId || inFlight.current) return;
      inFlight.current = true;

      const row = {
        member_id: memberId,
        circle_id: circleId,
        lat: point.lat,
        lng: point.lng,
        accuracy,
      };

      try {
        // No client timestamp: `updated_at` is stamped server-side (see the
        // touch trigger in schema.sql), so "last seen" never depends on the
        // reporting device's clock.
        const current = await supabase.from("positions").upsert(row);
        if (current.error) throw new Error(current.error.message);

        // History is best-effort: a failure here must not stop the live map.
        if (opts_.history) await supabase.from("position_history").insert(row);

        lastWritten.current = { at, ...point };
        lastFailedAt.current = null;
        setLastWriteAt(at);
      } catch (err) {
        lastFailedAt.current = Date.now();
        setFailure({
          kind: "error",
          message:
            err instanceof Error ? err.message : "Could not save location.",
        });
      } finally {
        inFlight.current = false;
      }
    },
    [circleId, memberId],
  );

  useEffect(() => {
    if (!memberId || paused || !hasGeolocation()) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const accuracy = pos.coords.accuracy ?? null;

        latest.current = { point, accuracy };
        setLastPoint(point);
        setFailure(null);

        const now = Date.now();
        // After a failed write, retry at the normal write cadence instead of
        // on every callback.
        const failedAt = lastFailedAt.current;
        if (failedAt !== null && now - failedAt < MIN_WRITE_INTERVAL_MS) return;

        const prev = lastWritten.current;
        if (prev) {
          const stale = now - prev.at >= MIN_WRITE_INTERVAL_MS;
          const moved = distanceMeters(prev, point) >= MIN_MOVE_METERS;
          if (!stale && !moved) return;
        }

        void write(point, accuracy, now, { history: true });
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

    const heartbeat = window.setInterval(() => {
      const known = latest.current;
      const prev = lastWritten.current;
      if (!known) return;
      if (prev && Date.now() - prev.at < HEARTBEAT_MS) return;
      void write(known.point, known.accuracy, Date.now(), { history: false });
    }, HEARTBEAT_MS);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(heartbeat);
    };
  }, [memberId, paused, write]);

  const status: ReporterStatus = !memberId
    ? "idle"
    : paused
      ? "paused"
      : !supported
        ? "unsupported"
        : failure
          ? failure.kind
          : lastPoint
            ? "reporting"
            : "prompting";

  const message =
    !supported && memberId
      ? "This browser has no Geolocation API."
      : active && failure
        ? failure.message
        : null;

  return { status, message, lastWriteAt, lastPoint };
}
