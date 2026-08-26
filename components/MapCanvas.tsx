"use client";

import { Fragment, useEffect, useMemo } from "react";
import {
  Circle,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { formatAgo } from "@/lib/geo";
import type { LatLng, MemberWithPosition, Place } from "@/lib/types";

/**
 * Leaflet touches `window` at import time, so this module must only ever be
 * reached through the ssr:false dynamic import in CircleMap.tsx.
 */

const FALLBACK_CENTER: [number, number] = [51.5074, -0.1278];

/**
 * A div-based pin, which sidesteps Leaflet's default marker images (whose URLs
 * break under bundlers) and lets each member keep their own colour.
 */
function pinFor(member: MemberWithPosition): L.DivIcon {
  const initial = member.name.trim().charAt(0).toUpperCase() || "?";
  const dimmed = member.sharing_paused ? "opacity:0.45;" : "";
  return L.divIcon({
    className: "member-pin-wrapper",
    html: `<div class="member-pin" style="background:${member.color};${dimmed}">${initial}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -18],
  });
}

/** Keeps every located member in view, without fighting manual panning. */
function FitToMembers({ points }: { points: [number, number][] }) {
  const map = useMap();
  const signature = points.map(([a, b]) => `${a.toFixed(4)},${b.toFixed(4)}`).join("|");

  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], Math.max(map.getZoom(), 14));
      return;
    }
    map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    // Refit only when the set of rounded positions actually changes, so a
    // stream of small GPS jitters does not yank the viewport continuously.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, map]);

  return null;
}

/** Only mounted while the member is choosing where a new place goes. */
function ClickToPick({ onPick }: { onPick: (point: LatLng) => void }) {
  useMapEvents({
    click: (event) => onPick({ lat: event.latlng.lat, lng: event.latlng.lng }),
  });
  return null;
}

export default function MapCanvas({
  members,
  places,
  focusedMemberId,
  picking,
  pendingPoint,
  onPickPoint,
}: {
  members: MemberWithPosition[];
  places: Place[];
  focusedMemberId: string | null;
  picking: boolean;
  pendingPoint: LatLng | null;
  onPickPoint: (point: LatLng) => void;
}) {
  const located = useMemo(
    () => members.filter((m) => m.position !== null),
    [members],
  );
  const points = useMemo(
    () =>
      located.map(
        (m) => [m.position!.lat, m.position!.lng] as [number, number],
      ),
    [located],
  );

  return (
    <MapContainer
      center={points[0] ?? FALLBACK_CENTER}
      zoom={points.length ? 14 : 3}
      className={`map-canvas${picking ? " is-picking" : ""}`}
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />

      <FitToMembers points={points} />
      {picking ? <ClickToPick onPick={onPickPoint} /> : null}

      {/* Geofences, drawn under the member pins. */}
      {places.map((place) => (
        <Circle
          key={place.id}
          center={[place.lat, place.lng]}
          radius={place.radius_m}
          pathOptions={{
            color: "#475569",
            weight: 1,
            dashArray: "4 4",
            fillOpacity: 0.06,
          }}
        >
          <Tooltip direction="top" permanent className="place-label">
            {place.name}
          </Tooltip>
        </Circle>
      ))}

      {pendingPoint ? (
        <Circle
          center={[pendingPoint.lat, pendingPoint.lng]}
          radius={30}
          pathOptions={{ color: "var(--accent)", weight: 2, fillOpacity: 0.25 }}
        />
      ) : null}

      {located.map((member) => {
        const position = member.position!;
        const latlng: [number, number] = [position.lat, position.lng];
        const focused = member.id === focusedMemberId;
        return (
          <Fragment key={member.id}>
            {position.accuracy ? (
              <Circle
                center={latlng}
                radius={position.accuracy}
                pathOptions={{
                  color: member.color,
                  weight: 1,
                  fillOpacity: focused ? 0.18 : 0.08,
                }}
              />
            ) : null}
            <Marker position={latlng} icon={pinFor(member)}>
              <Popup>
                <strong>{member.name}</strong>
                <br />
                {member.sharing_paused
                  ? "Sharing paused — this is their last known spot"
                  : formatAgo(position.updated_at)}
                {position.accuracy ? (
                  <>
                    <br />
                    accurate to ~{Math.round(position.accuracy)} m
                  </>
                ) : null}
              </Popup>
            </Marker>
          </Fragment>
        );
      })}
    </MapContainer>
  );
}
