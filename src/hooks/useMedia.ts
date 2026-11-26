import { useCallback, useEffect, useState } from 'react';
import { native, type ArtPayload, type MediaInfo } from '../lib/native';

/** Live media session + its artwork. `patch` lets controls update optimistically. */
export function useMedia() {
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [art, setArt] = useState<ArtPayload | null>(null);

  useEffect(() => {
    let live = true;
    // Subscribe first, then fill from the snapshot only if no event has arrived yet.
    const offMedia = native.onMedia((m) => live && setMedia(m));
    const offArt = native.onArt((a) => live && setArt(a));
    native.mediaSnapshot().then((s) => {
      if (!live) return;
      setMedia((m) => m ?? s.media);
      setArt((a) => a ?? s.art);
    });
    return () => {
      live = false;
      offMedia();
      offArt();
    };
  }, []);

  const patch = useCallback((p: Partial<MediaInfo>) => setMedia((m) => (m ? { ...m, ...p } : m)), []);
  const artUrl = art && media && art.key === media.artKey ? art.dataUrl : null;

  return { media, artUrl, patch };
}

/** Playback position at `now` (unix ms), advanced locally between backend updates. */
export function livePosition(media: MediaInfo, now = Date.now()): number {
  const elapsed = media.isPlaying && media.updatedAtMs > 0 ? Math.max(0, now - media.updatedAtMs) : 0;
  const pos = media.positionMs + elapsed;
  return media.durationMs > 0 ? Math.min(pos, media.durationMs) : pos;
}
