import type { TFunction } from 'i18next';

import type { EditorStrings } from './editor/types';

/**
 * The texts the editor shows, from the `blog` namespace (`editor.*`). Counted texts come in two
 * forms and carry `{n}`; the editor picks one (`counted` in node-views.tsx).
 */
export function editorStrings(t: TFunction<'blog'>): EditorStrings {
  // The texts that carry `{n}` use single braces: i18next leaves them alone and the editor fills
  // them in (it has no i18next).
  const e = (key: string) => t(`editor.${key}`);
  return {
    titlePlaceholder: e('titlePlaceholder'),
    regenerate: e('regenerate'),
    regenerating: e('regenerating'),
    changeCover: e('changeCover'),
    addCover: e('addCover'),
    insertText: e('insertText'),
    insertPhoto: e('insertPhoto'),
    insertPlace: e('insertPlace'),
    insertRoute: e('insertRoute'),
    insertNote: e('insertNote'),
    insertBar: e('insertBar'),
    onSite: e('onSite'),
    photoMissing: e('photoMissing'),
    captionPlaceholder: e('captionPlaceholder'),
    quotePlaceholder: e('quotePlaceholder'),
    voiceQuote: e('voiceQuote'),
    textQuote: e('textQuote'),
    moveUp: e('moveUp'),
    moveDown: e('moveDown'),
    remove: e('remove'),
    expandDay: e('expandDay'),
    collapseDay: e('collapseDay'),
    dayTitlePlaceholder: e('dayTitlePlaceholder'),
    routeAll: e('routeAll'),
    routeDay: e('routeDay'),
    routeEmpty: e('routeEmpty'),
    dayPlaces: e('dayPlaces'),
    dayPlacesOne: e('dayPlacesOne'),
    dayPhotos: e('dayPhotos'),
    dayPhotosOne: e('dayPhotosOne'),
    dayNotes: e('dayNotes'),
    dayNotesOne: e('dayNotesOne'),
    dayEmpty: e('dayEmpty'),
    unpublished: e('unpublished'),
    unpublishedOne: e('unpublishedOne'),
    publishNow: e('publishNow'),
    dismiss: e('dismiss'),
  };
}
