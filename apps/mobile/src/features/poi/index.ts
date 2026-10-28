// What other features use from the POI feature.
//
//   matchPoi(lat, lng, accuracyM?)  decide the place of a position: auto / suggest / none
//   markUsed(poiId)                 call when a record was linked to a place
//   poiName(poi)                    the name in the UI language
//   routes.pickPoi(...)             the picker (19); see src/navigation/picker-result.ts
export {
  matchPoi,
  markUsed,
  poiName,
  type MatchPoiOptions,
  type PoiAutoMatch,
  type PoiItem,
  type RemoteState,
} from './poi-service';
export { PhotoPoiValue } from './PhotoPoiValue';
