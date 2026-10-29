import { Image } from 'expo-image';
import type { ComponentProps } from 'react';

import type { ReceivedPhotoRow } from '@hereandthen/db';

import { receivedUri } from './received-repo';

/** A received photo from the app's own storage (never from the photo index). */
export function ReceivedImage({
  photo,
  contentFit = 'cover',
  style,
  accessibilityLabel,
}: {
  photo: Pick<ReceivedPhotoRow, 'id' | 'filePath'>;
  contentFit?: ComponentProps<typeof Image>['contentFit'];
  style?: ComponentProps<typeof Image>['style'];
  accessibilityLabel?: string;
}) {
  return (
    <Image
      source={{ uri: receivedUri(photo) }}
      recyclingKey={photo.id}
      contentFit={contentFit}
      transition={100}
      accessibilityLabel={accessibilityLabel}
      style={style}
    />
  );
}
