import { motion, useAnimationFrame, useMotionValue } from 'motion/react';
import { PauseIcon, PlayIcon, SkipNextIcon, SkipPreviousIcon } from '@solar-icons/react/bold';
import { MusicNoteIcon, MusicNotesIcon, VolumeCrossIcon, VolumeLoudIcon, VolumeSmallIcon } from '@solar-icons/react/linear';
import { useRef, useState } from 'react';
import { native, type MediaInfo, type SystemStatus } from '../../../lib/native';
import { livePosition } from '../../../hooks/useMedia';
import { useVolumeSlider } from '../../../hooks/useVolumeSlider';
import { useSettings } from '../../../lib/settings';
import { ArtThumb, appName, formatTime } from '../shared';
import { Slider } from '../Slider';
import { WaveProgress } from '../WaveProgress';
import { Empty, IconButton } from './common';

/** After a seek, trust our own position for this long so a stale backend sample can't yank the bar back. */
const SEEK_HOLD_MS = 1500;

interface Props {
  media: MediaInfo | null;
  artUrl: string | null;
  status: SystemStatus | null;
  onPatch: (p: Partial<MediaInfo>) => void;
}

export function MusicPanel({ media, artUrl, status, onPatch }: Props) {
  if (!media) {
    return (
      <Empty
        icon={<MusicNotesIcon size={34} />}
        title="Nothing playing"
        hint="Play something in Spotify, a browser or any media app and it shows up here."
      />
    );
  }
  return <NowPlaying media={media} artUrl={artUrl} status={status} onPatch={onPatch} />;
}

function NowPlaying({ media, artUrl, status, onPatch }: Props & { media: MediaInfo }) {
  const { progress: progressStyle } = useSettings();
  const hasTimeline = media.durationMs > 1000;
  const progress = useMotionValue(hasTimeline ? livePosition(media) / media.durationMs : 0);
  const dragging = useRef(false);
  const hold = useRef<{ ms: number; at: number } | null>(null);
  const [labelMs, setLabelMs] = useState(() => livePosition(media));
  const lastSec = useRef(-1);
  const volume = useVolumeSlider(status);

  const positionAt = (now: number) => {
    const h = hold.current;
    if (h) {
      if (now - h.at < SEEK_HOLD_MS) return Math.min(media.durationMs, h.ms + (media.isPlaying ? now - h.at : 0));
      hold.current = null;
    }
    return livePosition(media, now);
  };

  const showLabel = (ms: number) => {
    const sec = Math.floor(ms / 1000);
    if (sec !== lastSec.current) {
      lastSec.current = sec;
      setLabelMs(ms);
    }
  };

  useAnimationFrame(() => {
    if (dragging.current || !hasTimeline) return;
    const ms = positionAt(Date.now());
    progress.set(ms / media.durationMs);
    showLabel(ms);
  });

  const togglePlay = () => {
    const now = Date.now();
    const pos = positionAt(now);
    hold.current = null;
    onPatch({ isPlaying: !media.isPlaying, positionMs: pos, updatedAtMs: now });
    void native.playPause();
  };

  const commitSeek = (f: number) => {
    const ms = f * media.durationMs;
    const now = Date.now();
    hold.current = { ms, at: now };
    showLabel(ms);
    onPatch({ positionMs: ms, updatedAtMs: now });
    void native.seekTo(ms);
  };

  const VolumeIcon = volume.shown === 0 ? VolumeCrossIcon : volume.shown < 50 ? VolumeSmallIcon : VolumeLoudIcon;

  return (
    <div className="flex h-full flex-col px-6 pt-1 pb-3">
      <div className="flex items-center gap-5" style={{ height: 118 }}>
        <motion.div
          className="relative shrink-0"
          animate={{ scale: media.isPlaying ? 1 : 0.94 }}
          transition={{ type: 'spring', stiffness: 380, damping: 26 }}
        >
          <div className="shadow-[0_10px_26px_rgba(0,0,0,0.45)]" style={{ borderRadius: 22 }}>
            <ArtThumb src={artUrl} size={108} radius={22} />
          </div>
          {/* Source badge */}
          <span
            title={appName(media.sourceApp)}
            className="absolute -right-2.5 -bottom-2.5 grid size-9 place-items-center rounded-[12px] border-[3px] border-black bg-(--accent) text-black"
          >
            <MusicNoteIcon size={17} />
          </span>
        </motion.div>

        <div className="min-w-0 flex-1">
          <div className="truncate text-[10.5px] font-bold uppercase tracking-[0.08em] text-(--accent)">{appName(media.sourceApp)}</div>
          <div className="truncate font-display text-[22px] leading-[28px] font-bold">{media.title}</div>
          <div className="truncate text-[15px] leading-[21px] font-medium text-white/65">{media.artist || media.album}</div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <IconButton label="Previous" disabled={!media.canPrev} onClick={() => void native.prevTrack()} size={44}>
            <SkipPreviousIcon size={24} />
          </IconButton>
          <IconButton label={media.isPlaying ? 'Pause' : 'Play'} onClick={togglePlay} size={54} radius={16}>
            {media.isPlaying ? <PauseIcon size={32} /> : <PlayIcon size={32} />}
          </IconButton>
          <IconButton label="Next" disabled={!media.canNext} onClick={() => void native.nextTrack()} size={44}>
            <SkipNextIcon size={24} />
          </IconButton>
        </div>
      </div>

      <div className="mt-auto">
        <div className={hasTimeline ? '' : 'invisible'}>
          <WaveProgress
            value={progress}
            wave={progressStyle === 'wave'}
            playing={media.isPlaying}
            disabled={!media.canSeek || !hasTimeline}
            onDragChange={(d) => (dragging.current = d)}
            onScrub={(f) => showLabel(f * media.durationMs)}
            onCommit={commitSeek}
          />
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[12.5px] font-semibold tabular-nums text-white/60">
          <span className="w-12">{hasTimeline ? formatTime(labelMs) : ''}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void native.toggleMute()}
              title={volume.muted ? 'Unmute' : 'Mute'}
              className="grid size-7 place-items-center rounded-[9px] text-white/80 transition-colors hover:bg-white/[0.1]"
            >
              <VolumeIcon size={17} />
            </button>
            <div className="w-[160px]">
              <Slider label="Volume" thumb={[18, 12]} track={5} {...volume.bind} />
            </div>
          </div>
          <span className="w-12 text-right">{hasTimeline ? `-${formatTime(media.durationMs - labelMs)}` : ''}</span>
        </div>
      </div>
    </div>
  );
}
