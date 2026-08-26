"use client";

import { useState } from "react";
import type { LatLng, Place } from "@/lib/types";

const DEFAULT_RADIUS = 150;

export default function PlacesPanel({
  places,
  pendingPoint,
  currentPoint,
  onPickOnMap,
  onCancelPick,
  onAdd,
  onRemove,
}: {
  places: Place[];
  /** Point chosen by clicking the map, if the member is in picking mode. */
  pendingPoint: LatLng | null;
  /** This member's own position, for "use where I am now". */
  currentPoint: LatLng | null;
  onPickOnMap: () => void;
  onCancelPick: () => void;
  onAdd: (name: string, point: LatLng, radiusM: number) => Promise<void>;
  onRemove: (placeId: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [radius, setRadius] = useState(DEFAULT_RADIUS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const point = pendingPoint ?? currentPoint;
  const source = pendingPoint ? "the spot you picked" : "where you are now";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !point) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(name.trim(), point, radius);
      setName("");
      setRadius(DEFAULT_RADIUS);
      onCancelPick();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the place.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <form onSubmit={submit} className="stack">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Place name, e.g. Home"
          maxLength={40}
          aria-label="Place name"
        />

        <label className="field">
          <span className="field-label">
            Alert radius <strong>{radius} m</strong>
          </span>
          <input
            type="range"
            min={50}
            max={2000}
            step={25}
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
          />
        </label>

        {pendingPoint ? (
          <button type="button" className="secondary" onClick={onCancelPick}>
            Use where I am instead
          </button>
        ) : (
          <button type="button" className="secondary" onClick={onPickOnMap}>
            Pick a spot on the map
          </button>
        )}

        <button
          type="submit"
          className="primary"
          disabled={busy || !name.trim() || !point}
        >
          {busy ? "Saving…" : "Add place"}
        </button>

        <p className="fineprint">
          {point
            ? `Will be centred on ${source}.`
            : "Waiting for your location — or pick a spot on the map."}
        </p>
      </form>

      {error ? <p className="error small">{error}</p> : null}

      {places.length === 0 ? (
        <p className="muted small">
          No places yet. Add Home or School and the circle gets an alert when
          someone arrives or leaves.
        </p>
      ) : (
        <ul className="plain-list">
          {places.map((place) => (
            <li key={place.id} className="place-row">
              <span className="member-text">
                <span className="member-name">{place.name}</span>
                <span className="member-sub">{place.radius_m} m radius</span>
              </span>
              <button
                type="button"
                className="link danger"
                onClick={() => void onRemove(place.id)}
                aria-label={`Delete ${place.name}`}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
