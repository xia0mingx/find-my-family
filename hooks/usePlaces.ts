"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { LatLng, Place } from "@/lib/types";

/** The circle's named places, kept live so every member sees the same fences. */
export function usePlaces(circleId: string) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from("places")
      .select("*")
      .eq("circle_id", circleId)
      .order("created_at", { ascending: true });

    if (loadError) {
      setError(loadError.message);
      return;
    }
    setPlaces((data ?? []) as Place[]);
    setError(null);
  }, [circleId]);

  useEffect(() => {
    const channel = supabase
      .channel(`places:${circleId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "places",
          filter: `circle_id=eq.${circleId}`,
        },
        () => void load(),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void load();
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [circleId, load]);

  const addPlace = useCallback(
    async (name: string, point: LatLng, radiusM: number) => {
      const { error: insertError } = await supabase.from("places").insert({
        circle_id: circleId,
        name,
        lat: point.lat,
        lng: point.lng,
        radius_m: radiusM,
      });
      if (insertError) throw new Error(insertError.message);
      await load();
    },
    [circleId, load],
  );

  const removePlace = useCallback(
    async (placeId: string) => {
      const { error: deleteError } = await supabase
        .from("places")
        .delete()
        .eq("id", placeId);
      if (deleteError) throw new Error(deleteError.message);
      await load();
    },
    [load],
  );

  return { places, error, addPlace, removePlace, reload: load };
}
