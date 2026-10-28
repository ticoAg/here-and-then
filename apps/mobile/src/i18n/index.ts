import { resolveLanguage, type Language } from '@hereandthen/core';
import { getLocales } from 'expo-localization';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import { resources } from './resources';

/** The device's preferred language among the supported ones. */
export function detectLanguage(): Language {
  return resolveLanguage(getLocales().map((l) => l.languageTag));
}

/**
 * The app's i18next instance. Import this module once, before the first screen renders
 * (app/_layout.tsx does); `useTranslation` then finds it through `initReactI18next`.
 */
export const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: detectLanguage(),
  fallbackLng: 'en',
  defaultNS: 'common',
  // Resources are bundled, so initialisation is synchronous and screens never see missing keys.
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes already
});
