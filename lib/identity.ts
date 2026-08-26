"use client";

/**
 * Who am I? There is no login, so identity is a member row id remembered in
 * localStorage, keyed per circle — the same browser opening two different
 * circles is two different members.
 *
 * Nothing here is a security boundary; see the access-model note in
 * supabase/schema.sql.
 */

const key = (circleId: string) => `fmf:member:${circleId}`;

export type StoredIdentity = { memberId: string; name: string };

export function loadIdentity(circleId: string): StoredIdentity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key(circleId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredIdentity>;
    if (!parsed.memberId || !parsed.name) return null;
    return { memberId: parsed.memberId, name: parsed.name };
  } catch {
    return null;
  }
}

export function saveIdentity(circleId: string, identity: StoredIdentity): void {
  try {
    window.localStorage.setItem(key(circleId), JSON.stringify(identity));
  } catch {
    // Private-mode or storage-disabled browsers: the member simply gets asked
    // for a name again on reload.
  }
}

export function clearIdentity(circleId: string): void {
  try {
    window.localStorage.removeItem(key(circleId));
  } catch {
    /* nothing to do */
  }
}

const PALETTE = [
  "#2563eb",
  "#dc2626",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#65a30d",
];

/** Stable per-name colour, so a member keeps the same pin between sessions. */
export function colorForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 100000;
  }
  return PALETTE[hash % PALETTE.length];
}
