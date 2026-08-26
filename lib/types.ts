export type Member = {
  id: string;
  circle_id: string;
  name: string;
  color: string;
  sharing_paused: boolean;
  created_at: string;
};

export type Position = {
  member_id: string;
  circle_id: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  updated_at: string;
};

/** A member joined with their latest position, which is what the map renders. */
export type MemberWithPosition = Member & { position: Position | null };

export type Place = {
  id: string;
  circle_id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  created_at: string;
};

export type EventKind = "arrive" | "leave";

/**
 * A geofence transition. Emitted by the `positions_geofence` trigger, never by
 * the client — see supabase/schema.sql.
 */
export type CircleEvent = {
  id: number;
  circle_id: string;
  member_id: string;
  place_id: string;
  kind: EventKind;
  occurred_at: string;
  member: { name: string; color: string } | null;
  place: { name: string } | null;
};

export type LatLng = { lat: number; lng: number };
