/** A photo to show on the map. Domain data only: no styles, layers or SDK objects. */
export type MapPhoto = {
  id: string;
  /** WGS-84 degrees. The caller passes the corrected position when the user corrected it. */
  lat: number;
  lng: number;
  /** Camera heading in degrees clockwise from north; null when unknown. */
  headingDeg: number | null;
};

export type MapViewport = {
  center: { lat: number; lng: number };
  zoom: number;
};

export type PhotoMapProps = {
  photos: readonly MapPhoto[];
  onSelectPhoto?: (id: string) => void;
  initialViewport?: MapViewport;
  onViewportChange?: (viewport: MapViewport) => void;
  /** Called once after the style has loaded. */
  onReady?: () => void;
};
