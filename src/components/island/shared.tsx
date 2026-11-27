import { motion, type Transition } from 'motion/react';
import type { ReactNode } from 'react';

export type IslandMode = 'idle' | 'compact' | 'banner' | 'expanded';

/** Pill geometry per state (outer size incl. the 1px border). */
export const SIZES: Record<IslandMode, { width: number; height: number; radius: number }> = {
  idle: { width: 180, height: 34, radius: 17 },
  compact: { width: 260, height: 38, radius: 19 },
  banner: { width: 400, height: 58, radius: 29 },
  expanded: { width: 620, height: 252, radius: 38 },
};

/** Notch style: bottom corner radius and the concave shoulder that melts into the screen edge. */
export const NOTCH: Record<IslandMode, { radius: number; flare: number }> = {
  idle: { radius: 14, flare: 10 },
  compact: { radius: 16, flare: 11 },
  banner: { radius: 24, flare: 12 },
  expanded: { radius: 42, flare: 18 },
};

/** Three-dot tab that stays at the edge after the island auto-hides. */
export const HIDDEN_ISLAND = {
  island: { width: 64, height: 16, radius: 8, flare: 0, top: 4 },
  notch: { width: 64, height: 16, radius: 8, flare: 6, top: 0 },
} as const;

/**
 * Exact notch outline as an SVG path: full-width top edge, concave shoulders of radius `f`
 * curving down into the body, straight sides, and round bottom corners of radius `r`.
 * `w` is the body width (the box is w + 2f wide), `h` the height.
 */
export function notchPath(w: number, h: number, r: number, f: number): string {
  const W = w + 2 * f;
  const rr = Math.max(0, Math.min(r, w / 2, h - f));
  return [
    'M0 0',
    `H${W}`,
    `A${f} ${f} 0 0 0 ${W - f} ${f}`,
    `V${h - rr}`,
    `A${rr} ${rr} 0 0 1 ${W - f - rr} ${h}`,
    `H${f + rr}`,
    `A${rr} ${rr} 0 0 1 ${f} ${h - rr}`,
    `V${f}`,
    `A${f} ${f} 0 0 0 0 0`,
    'Z',
  ].join(' ');
}

export const ISLAND_SPRING: Transition = { type: 'spring', stiffness: 420, damping: 32, mass: 0.8 };

const contentTransition: Transition = { duration: 0.22, ease: [0.25, 0.8, 0.25, 1] };

/**
 * One state's content. It is laid out at that state's full size and centred, so text never
 * reflows while the pill springs open: the pill simply reveals it.
 */
export function View({ mode, children }: { mode: IslandMode; children: ReactNode }) {
  const { width, height } = SIZES[mode];
  return (
    <motion.div
      className="absolute inset-0 flex items-start justify-center"
      initial={{ opacity: 0, filter: 'blur(6px)' }}
      animate={{ opacity: 1, filter: 'blur(0px)', transition: { ...contentTransition, delay: 0.05 } }}
      exit={{ opacity: 0, filter: 'blur(4px)', transition: { duration: 0.12 } }}
    >
      <div className="shrink-0" style={{ width: width - 2, height: height - 2 }}>
        {children}
      </div>
    </motion.div>
  );
}

/** Four bars that bounce while audio plays and settle when paused. */
export function Waveform({ playing, height = 14, barWidth = 3 }: { playing: boolean; height?: number; barWidth?: number }) {
  const bars = [
    { d: 0.9, delay: 0 },
    { d: 0.76, delay: 0.2 },
    { d: 1.04, delay: 0.42 },
    { d: 0.82, delay: 0.1 },
  ];
  return (
    <div className="flex items-center" style={{ height, gap: barWidth * 0.8 }} aria-hidden>
      {bars.map((b, i) => (
        <motion.span
          key={i}
          className="block h-full rounded-full bg-(--accent)"
          style={{ width: barWidth, originY: 0.5 }}
          animate={playing ? { scaleY: [0.3, 1, 0.45, 0.85, 0.3] } : { scaleY: 0.25 }}
          transition={
            playing
              ? { duration: b.d * 1.6, delay: b.delay, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.3 }
          }
        />
      ))}
    </div>
  );
}

export function ArtThumb({ src, size, radius }: { src: string | null; size: number; radius: number }) {
  return src ? (
    <img src={src} alt="" draggable={false} className="block shrink-0 object-cover" style={{ width: size, height: size, borderRadius: radius }} />
  ) : (
    <span className="block shrink-0 bg-white/10" style={{ width: size, height: size, borderRadius: radius }} />
  );
}

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatClock(d: Date): string {
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
}

const APP_NAMES: [RegExp, string][] = [
  [/spotify/i, 'Spotify'],
  [/msedge/i, 'Edge'],
  [/chrome/i, 'Chrome'],
  [/brave/i, 'Brave'],
  [/opera/i, 'Opera'],
  [/308046B0AF4A39CB|firefox/i, 'Firefox'],
  [/ZuneMusic/i, 'Media Player'],
  [/AppleMusic/i, 'Apple Music'],
  [/vlc/i, 'VLC'],
  [/foobar/i, 'foobar2000'],
  [/discord/i, 'Discord'],
  [/tidal/i, 'TIDAL'],
];

export function appName(id: string): string {
  for (const [re, name] of APP_NAMES) if (re.test(id)) return name;
  return id.replace(/\.exe$/i, '').replace(/^.*[!\\]/, '').replace(/_.*$/, '') || 'Media';
}
