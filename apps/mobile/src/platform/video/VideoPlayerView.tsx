import { useVideoPlayer, VideoView } from 'expo-video';

import type { VideoPlayerViewProps } from './types';

/** Inline player with the system controls for a local video. */
export function VideoPlayerView({ uri, style, autoPlay = true }: VideoPlayerViewProps) {
  const player = useVideoPlayer({ uri }, (p) => {
    p.loop = false;
    if (autoPlay) p.play();
  });
  return <VideoView player={player} style={style} nativeControls contentFit="contain" />;
}
