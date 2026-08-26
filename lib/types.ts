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
