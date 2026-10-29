import type { PhotoRef } from '../media-index';

/** A photo to show on the map. Domain data only: no styles, layers or SDK objects. */
export type MapPhoto = {
  id: string;
  /** WGS-84 degrees. The caller passes the corrected position when the user corrected it. */
  lat: number;
  lng: number;
  /** Camera heading in degrees clockwise from north; null when unknown. */
  headingDeg: number | null;
  /**
   * The original, so the map can show a thumbnail for the photos in view. Photos without it
   * (the synthetic benchmark data) are drawn as plain dots.
   */
  source?: PhotoRef;
};

/**
 * A public photo of the public layer (prototype 11): drawn as a square thumbnail loaded from a
 * URL, not from the device. Domain data only.
 */
export type MapPublicPhoto = {
  id: string;
  /** WGS-84 degrees. An approximate location is passed as it is (the centre of its cell). */
  lat: number;
  lng: number;
  /** Camera heading in degrees clockwise from north; null when unknown. */
  headingDeg: number | null;
  /** Thumbnail image URL (about 320 px on the long edge). */
  thumbUrl: string;
};

/** WGS-84 box. `west > east` means it crosses the antimeridian. */
export type MapBounds = { south: number; west: number; north: number; east: number };

export type MapCamera = {
  center: { lat: number; lng: number };
  zoom: number;
};

/** What the map currently shows. `bounds` is the visible area. */
export type MapViewport = MapCamera & { bounds: MapBounds };

/**
 * Moves the camera when `key` changes (and once on mount if present). Give either `bounds` to
 * fit them, or `center` and `zoom`. Changing the other fields without changing `key` does nothing.
 */
export type MapCameraTarget = {
  key: string | number;
  bounds?: MapBounds;
  center?: { lat: number; lng: number };
  zoom?: number;
  /**
   * Pixels kept free around `bounds`. Default: 120 on top, 300 at the bottom (the map screen's
   * panel), 48 at the sides. A screen with a taller sheet passes its own.
   */
  padding?: { top: number; right: number; bottom: number; left: number };
};

/** One stretch of a trip's route, for example one day. */
export type MapRouteSegment = {
  id: string;
  /** In travel order, WGS-84. Fewer than two points draw nothing. */
  points: readonly { lat: number; lng: number }[];
  /** `active` is drawn thick in the accent color, `normal` dark, `muted` thin and light. */
  tone: 'active' | 'normal' | 'muted';
};

/** A numbered dot of the trip's route; the number matches the event list. */
export type MapEventMarker = {
  id: string;
  lat: number;
  lng: number;
  /** 1-based number printed in the dot. */
  number: number;
  /** `current` is the accent color (the event in progress), `muted` a day that is not selected. */
  tone?: 'normal' | 'current' | 'muted';
  /** Drawn with a ring: the event chosen in the list. */
  selected?: boolean;
};

/** A circle on the ground, for example a privacy zone. */
export type MapCircle = {
  center: { lat: number; lng: number };
  radiusM: number;
};

export type PhotoMapProps = {
  photos: readonly MapPhoto[];
  /** A photo marker was tapped. */
  onSelectPhoto?: (id: string) => void;
  /**
   * Public photos, drawn as square thumbnails with the same heading fan, unknown-heading ring and
   * clustering as `photos`, under them. Absent: no public layer (nothing is drawn or queried).
   */
  publicPhotos?: readonly MapPublicPhoto[];
  /** The public photo to highlight; it is drawn above the others, even inside a cluster. */
  selectedPublicId?: string | null;
  /** A public photo marker was tapped. */
  onSelectPublicPhoto?: (id: string) => void;
  initialViewport?: MapCamera;
  cameraTarget?: MapCameraTarget;
  /**
   * The view changed (pan, zoom, rotate) and has settled, or it is the first view after the map
   * loaded. Not called while a gesture is in progress.
   */
  onViewportChange?: (viewport: MapViewport) => void;
  /** Called once after the style has loaded. */
  onReady?: () => void;
  /** Pixels at the bottom covered by a sheet; the attribution is drawn above them. */
  bottomInset?: number;
  /** A trip's route, drawn under the photos. Absent or empty: no route. */
  route?: readonly MapRouteSegment[];
  /** Numbered event dots, drawn above the photos. */
  eventMarkers?: readonly MapEventMarker[];
  /** An event dot was tapped. */
  onSelectEvent?: (id: string) => void;
  /** A translucent circle with an outline, drawn under the photos. Absent: no circle. */
  circle?: MapCircle;
};
