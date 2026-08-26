"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { CircleEvent } from "@/lib/types";

const FEED_LIMIT = 40;

const SELECT =
  "id, circle_id, member_id, place_id, kind, occurred_at, " +
  "member:members(name, color), place:places(name)";

/**
 * The circle's arrive/leave feed. This is the reliable alert channel — Web
 * Push is the enhancement on top, and may be unavailable or unconfigured.
 *
 * `onNew` fires only for events that appear after the first load, so opening
 * the app does not replay the whole backlog as notifications.
 */
export function useEvents(
  circleId: string,
  onNew?: (event: CircleEvent) => void,
) {
  const [events, setEvents] = useState<CircleEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const highestSeen = useRef<number | null>(null);
  const notify = useRef(onNew);

  // Kept in a ref so a changing callback identity does not resubscribe the
  // channel; written in an effect rather than during render.
  useEffect(() => {
    notify.current = onNew;
  }, [onNew]);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from("events")
      .select(SELECT)
      .eq("circle_id", circleId)
      .order("occurred_at", { ascending: false })
      .limit(FEED_LIMIT);

    if (loadError) {
      setError(loadError.message);
      return;
    }

    // Supabase types embedded relations as possibly-arrays; the shape here is
    // a single row per FK, so narrow it once rather than at every use.
    const rows = (data ?? []) as unknown as CircleEvent[];
    setEvents(rows);
    setError(null);

    const previous = highestSeen.current;
    const newest = rows.reduce((max, e) => Math.max(max, e.id), 0);
    highestSeen.current = newest;

    // First load establishes the baseline silently.
    if (previous === null) return;
    for (const event of rows.filter((e) => e.id > previous).reverse()) {
      notify.current?.(event);
    }
  }, [circleId]);

  useEffect(() => {
    // `events.id` is a global bigserial, so a baseline carried over from a
    // previous circle would replay (or suppress) the new circle's backlog.
    highestSeen.current = null;

    const channel = supabase
      .channel(`events:${circleId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "events",
          filter: `circle_id=eq.${circleId}`,
        },
        // Reload rather than using the payload: the realtime row has no joined
        // member or place name.
        () => void load(),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void load();
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [circleId, load]);

  return { events, error, reload: load };
}
