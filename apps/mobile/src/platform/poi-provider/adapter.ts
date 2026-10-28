import type { PoiProvider } from './types';

/**
 * Placeholder until the Worker proxy client lands (M2, issue #22). The feature that builds the
 * proxy replaces this file with its adapter and nothing else in the app changes.
 */
export const poiProvider: PoiProvider = {
  isSupported: () => false,
  nearby: () => Promise.resolve([]),
  search: () => Promise.resolve([]),
};
