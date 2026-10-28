import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { GalleryScreen } from '@/features/gallery/GalleryScreen';
import { TimelineScreen } from '@/features/timeline/TimelineScreen';
import { parseGalleryParams } from '@/navigation/routes';

/**
 * 06 图库 and 05 时间轴 (#14, #13) behind one tab. The timeline is the toggle in the gallery's top
 * right (and the grid the toggle in the timeline's), so both are views of the same screen rather
 * than two routes: the URL stays `/gallery`, and the `sourceId` / `status` params from 我的 apply
 * to whichever view is showing. The view is plain screen state; it resets when the app restarts.
 */
export default function GalleryRoute() {
  const scope = parseGalleryParams(useLocalSearchParams());
  const [view, setView] = useState<'grid' | 'timeline'>('grid');
  return view === 'grid' ? (
    <GalleryScreen scope={scope} onShowTimeline={() => setView('timeline')} />
  ) : (
    <TimelineScreen scope={scope} onShowGrid={() => setView('grid')} />
  );
}
