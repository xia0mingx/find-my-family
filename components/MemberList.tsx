"use client";

import { formatAgo } from "@/lib/geo";
import type { MemberWithPosition } from "@/lib/types";

export default function MemberList({
  members,
  meId,
  focusedMemberId,
  onFocus,
}: {
  members: MemberWithPosition[];
  meId: string | null;
  focusedMemberId: string | null;
  onFocus: (memberId: string | null) => void;
}) {
  if (members.length === 0) {
    return <p className="muted">Nobody has joined this circle yet.</p>;
  }

  return (
    <ul className="member-list">
      {members.map((member) => {
        const selected = member.id === focusedMemberId;
        return (
          <li key={member.id}>
            <button
              type="button"
              className={`member-row${selected ? " is-selected" : ""}`}
              onClick={() => onFocus(selected ? null : member.id)}
            >
              <span className="avatar" style={{ background: member.color }}>
                {member.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
              <span className="member-text">
                <span className="member-name">
                  {member.name}
                  {member.id === meId ? <span className="tag">you</span> : null}
                </span>
                <span className="member-sub">
                  {member.sharing_paused
                    ? "Sharing paused"
                    : formatAgo(member.position?.updated_at)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
