import { launchImageLibraryAsync } from 'expo-image-picker';

import type { MediaPicker } from './types';

/** expo-image-picker implementation (Android and iOS). */
export const mediaPicker: MediaPicker = {
  async pickImages({ limit }) {
    const result = await launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: limit > 1,
      selectionLimit: Math.max(1, limit),
      orderedSelection: true,
      exif: false,
      quality: 1,
    });
    if (result.canceled) return [];
    return result.assets.map((a) => ({
      uri: a.uri,
      assetId: a.assetId ?? null,
      width: a.width,
      height: a.height,
    }));
  },

  async pickVideo() {
    const result = await launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsMultipleSelection: false,
    });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return null;
    return {
      uri: asset.uri,
      durationMs: asset.duration ?? null,
      width: asset.width,
      height: asset.height,
    };
  },
};
