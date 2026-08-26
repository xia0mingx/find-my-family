"use client";

import dynamic from "next/dynamic";
import type { MemberWithPosition } from "@/lib/types";

/**
 * Client-side boundary for the map. Leaflet cannot be server-rendered, and
 * `ssr: false` is only permitted inside a client component — hence this file.
 */
const MapCanvas = dynamic(() => import("./MapCanvas"), {
  ssr: false,
  loading: () => <div className="map-canvas map-placeholder">Loading map…</div>,
});

export default function CircleMap(props: {
  members: MemberWithPosition[];
  focusedMemberId: string | null;
}) {
  return <MapCanvas {...props} />;
}
