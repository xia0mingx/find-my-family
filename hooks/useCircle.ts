"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { Member, MemberWithPosition, Position } from "@/lib/types";

/**
 * Everyone in a circle plus their current position, kept live.
 *
 * Reads `positions` (one row per member) rather than the history table, so the
 * cost of this subscription does not grow as trails accumulate.
 */
export function useCircle(circleId: string) {
  const [members, setMembers] = useState<MemberWithPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Mirror of the loaded member ids, so the realtime handler can check
  // membership without reading state inside a setMembers updater — updaters
  // must stay pure, and StrictMode double-invokes them.
  const knownIds = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    const [memberRes, positionRes] = await Promise.all([
      supabase.from("members").select("*").eq("circle_id", circleId),
      supabase.from("positions").select("*").eq("circle_id", circleId),
    ]);

    if (memberRes.error || positionRes.error) {
      setError(memberRes.error?.message ?? positionRes.error?.message ?? null);
      setLoading(false);
      return;
    }

    const byMember = new Map<string, Position>();
    for (const p of (positionRes.data ?? []) as Position[]) {
      byMember.set(p.member_id, p);
    }

    const list = ((memberRes.data ?? []) as Member[])
      .map((m) => ({ ...m, position: byMember.get(m.id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    knownIds.current = new Set(list.map((m) => m.id));
    setMembers(list);
    setError(null);
    setLoading(false);
  }, [circleId]);

  useEffect(() => {
    // One channel for both tables. Position payloads are merged into local
    // state; membership changes trigger a reload, since a new member has no
    // entry to merge into yet.
    const channel = supabase
      .channel(`circle:${circleId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "positions",
          filter: `circle_id=eq.${circleId}`,
        },
        (payload) => {
          // `new` is empty on DELETE, hence the guard rather than a cast.
          const incoming = payload.new as Partial<Position>;
          if (!incoming?.member_id) return;
          const position = incoming as Position;

          // A position for a member we have not loaded yet means someone new
          // joined and started reporting — reload for their row.
          if (!knownIds.current.has(position.member_id)) {
            void load();
            return;
          }
          setMembers((prev) =>
            prev.map((m) =>
              m.id === position.member_id ? { ...m, position } : m,
            ),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "members",
          filter: `circle_id=eq.${circleId}`,
        },
        () => void load(),
      )
      .subscribe((status) => {
        // First load happens once the subscription is live, so nothing that
        // changes between the fetch and the subscribe can slip through.
        if (status === "SUBSCRIBED") void load();
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [circleId, load]);

  return { members, loading, error, reload: load };
}
