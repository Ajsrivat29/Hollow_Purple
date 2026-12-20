/**
 * Muted map styles matching the site palette. Applied only when no Map ID is
 * configured (Google ignores inline styles on maps with a Map ID). Google's own
 * POI pins are hidden so only our markers compete for attention.
 */
type Style = google.maps.MapTypeStyle[];

export const LIGHT_MAP_STYLE: Style = [
  { elementType: "geometry", stylers: [{ color: "#f5f5f7" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#6e6e73" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#f5f5f7" }, { weight: 3 }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#d2d2d7" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#1d1d1f" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#e2efe6" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#e8e8ed" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#e8e8ed" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#d2d2d7" }] },
  { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#a1a1a6" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#d5e3ea" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#86868b" }] },
];

export const DARK_MAP_STYLE: Style = [
  { elementType: "geometry", stylers: [{ color: "#1d1d1f" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8e8e93" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1d1d1f" }, { weight: 3 }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#3a3a3c" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#d1d1d6" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#18241d" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2c2c2e" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1d1d1f" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3a3a3c" }] },
  { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#636366" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0e1a21" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#636366" }] },
];
