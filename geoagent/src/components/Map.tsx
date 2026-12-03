"use client";

import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import type { Anchor, Place, Ranked } from "@/lib/types";

interface MapProps {
  anchor: Anchor | null;
  radiusM: number;
  results: Ranked[];
  desserts: Place[];
  selectedId: string | null;
}

function MapController({
  anchor,
  results,
  selectedId,
}: {
  anchor: Anchor | null;
  results: Ranked[];
  selectedId: string | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!anchor) return;
    const points: [number, number][] = [[anchor.lat, anchor.lon]];
    for (const r of results) {
      points.push([r.place.lat, r.place.lon]);
      if (r.nearestDessert) {
        points.push([r.nearestDessert.lat, r.nearestDessert.lon]);
      }
    }
    if (points.length === 1) {
      map.setView(points[0], 14);
    } else {
      map.fitBounds(points, { padding: [40, 40], maxZoom: 16 });
    }
  }, [map, anchor, results]);

  useEffect(() => {
    if (!selectedId) return;
    const match = results.find((r) => r.place.id === selectedId);
    if (match) {
      map.flyTo([match.place.lat, match.place.lon], 16, { duration: 0.6 });
    }
  }, [map, results, selectedId]);

  return null;
}

export default function GeoMap({
  anchor,
  radiusM,
  results,
  desserts,
  selectedId,
}: MapProps) {
  const center: [number, number] = anchor
    ? [anchor.lat, anchor.lon]
    : [37.7897, -122.4014];

  return (
    <MapContainer
      center={center}
      zoom={14}
      style={{ height: "100%", width: "100%" }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapController anchor={anchor} results={results} selectedId={selectedId} />

      {anchor && (
        <>
          <Circle
            center={[anchor.lat, anchor.lon]}
            radius={radiusM}
            pathOptions={{
              color: "#2563eb",
              weight: 1.5,
              fillColor: "#3b82f6",
              fillOpacity: 0.06,
            }}
          />
          <CircleMarker
            center={[anchor.lat, anchor.lon]}
            radius={9}
            pathOptions={{
              color: "#1d4ed8",
              fillColor: "#2563eb",
              fillOpacity: 0.95,
            }}
          >
            <Popup>
              <strong>Anchor:</strong> {anchor.label}
            </Popup>
          </CircleMarker>
        </>
      )}

      {desserts.map((d) => (
        <CircleMarker
          key={`dessert-${d.id}`}
          center={[d.lat, d.lon]}
          radius={5}
          pathOptions={{
            color: "#be185d",
            fillColor: "#ec4899",
            fillOpacity: 0.85,
          }}
        >
          <Popup>
            <strong>{d.name}</strong>
            <br />
            Dessert ({d.tags.amenity || d.tags.shop || "sweet"})
          </Popup>
        </CircleMarker>
      ))}

      {results.slice(0, 3).map((r) =>
        r.nearestDessert ? (
          <Polyline
            key={`line-${r.place.id}`}
            positions={[
              [r.place.lat, r.place.lon],
              [r.nearestDessert.lat, r.nearestDessert.lon],
            ]}
            pathOptions={{
              color: "#db2777",
              weight: 2,
              dashArray: "6 6",
            }}
          />
        ) : null,
      )}

      {results.map((r, i) => {
        const isSelected = r.place.id === selectedId;
        return (
          <CircleMarker
            key={`food-${r.place.id}`}
            center={[r.place.lat, r.place.lon]}
            radius={isSelected ? 11 : 8}
            pathOptions={{
              color: isSelected ? "#1d4ed8" : "#991b1b",
              weight: isSelected ? 3 : 2,
              fillColor: "#dc2626",
              fillOpacity: 0.9,
            }}
          >
            <Popup>
              <strong>
                #{i + 1} {r.place.name}
              </strong>
              <br />
              {r.place.cuisine || r.place.tags.amenity || "restaurant"} ·{" "}
              {r.place.distance_m}m
              {r.hours && r.hours.status !== "unknown" && (
                <>
                  <br />
                  {r.hours.alert ??
                    (r.hours.status === "open" ? "Open" : "Closed")}
                  {r.hours.raw ? ` (${r.hours.raw})` : ""}
                </>
              )}
              {r.nearestDessert && (
                <>
                  <br />
                  Dessert: {r.nearestDessert.name} ({r.nearestDessert.distance_m}m)
                </>
              )}
            </Popup>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}
