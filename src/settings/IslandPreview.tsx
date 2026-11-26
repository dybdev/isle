import { PauseIcon, SkipNextIcon, SkipPreviousIcon } from '@solar-icons/react/bold';
import { MusicNoteIcon } from '@solar-icons/react/linear';
import { motion } from 'motion/react';
import type { CSSProperties } from 'react';
import type { Settings } from '../lib/settings';
import { NOTCH, SIZES, notchPath } from '../components/island/shared';
import { PANEL_META } from '../components/island/ExpandedView';

const SURFACE: Record<Settings['surface'], string> = {
  black: '#000',
  graphite: '#1c1c20',
  glass: 'rgba(10,10,14,0.3)',
  tinted: 'color-mix(in oklab, var(--accent) 26%, #060607)',
};

/** Live preview of the open island with the current appearance settings. */
export function IslandPreview({ settings }: { settings: Settings }) {
  const notch = settings.style === 'notch';
  const accent = settings.accent === 'auto' ? '#f0a35e' : settings.accent;
  const scale = 0.78;
  const { width: w, height: h } = SIZES.expanded;
  const r = Math.max(6, (notch ? NOTCH.expanded.radius : SIZES.expanded.radius) * settings.roundness);
  const f = notch ? NOTCH.expanded.flare : 0;
  const wavePath = Array.from({ length: 56 }, (_, i) => `${i === 0 ? 'M' : 'L'}${i * 4} ${11 + Math.sin(i * 1.05) * 3.2}`).join(' ');

  return (
    <div
      className="relative mb-6 flex h-[250px] items-start justify-center overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#2b3a67,#6c3f73_45%,#c56b5a)]"
      style={{ '--accent': accent } as CSSProperties}
    >
      <motion.div
        layout
        className="relative origin-top"
        style={{
          width: w + 2 * f,
          height: h,
          scale,
          marginTop: notch ? 0 : 10,
          clipPath: notch ? `path('${notchPath(w, h, r, f)}')` : undefined,
          borderRadius: notch ? 0 : r,
          background: SURFACE[settings.surface],
          border: !notch && settings.surface !== 'black' ? '1px solid rgba(255,255,255,0.12)' : undefined,
          filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.4))',
          backdropFilter: settings.surface === 'glass' ? 'blur(14px) saturate(1.9)' : undefined,
          boxShadow:
            settings.surface === 'glass' && !notch
              ? 'inset 0 1px 0.5px rgba(255,255,255,0.55), inset 0 -1px 1px rgba(255,255,255,0.2), inset 0 0 0 1px rgba(255,255,255,0.13)'
              : undefined,
        }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      >
        <div className="absolute inset-y-0 text-white" style={{ left: f, right: f }}>
          {/* tab row */}
          <div className="flex h-[42px] items-center justify-center gap-1 pt-1.5 text-white/50">
            {Object.values(PANEL_META).map(({ Icon }, i) => (
              <span key={i} className={`grid h-[30px] w-[34px] place-items-center ${i === 0 ? 'text-white' : ''}`}>
                <Icon size={18} />
              </span>
            ))}
          </div>
          {/* player */}
          <div className="flex items-center gap-5 px-6" style={{ height: 118 }}>
            <div className="relative size-[108px] shrink-0 rounded-[22px] bg-[linear-gradient(160deg,#ff9a62,#c2416b_55%,#3b1f5c)]">
              <span className="absolute -right-2.5 -bottom-2.5 grid size-9 place-items-center rounded-[12px] border-[3px] border-black bg-(--accent) text-black">
                <MusicNoteIcon size={17} />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-(--accent)">Spotify</div>
              <div className="font-display text-[22px] font-bold">Neon Harbor</div>
              <div className="text-[15px] font-medium text-white/65">Midnight Drive</div>
            </div>
            <div className="flex items-center gap-2">
              <SkipPreviousIcon size={24} />
              <PauseIcon size={32} />
              <SkipNextIcon size={24} />
            </div>
          </div>
          {/* progress */}
          <div className="px-6 pt-2">
            <svg width="100%" height="22" viewBox="0 0 560 22" preserveAspectRatio="none">
              {settings.progress === 'wave' ? (
                <path d={wavePath} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
              ) : (
                <line x1="0" y1="11" x2="220" y2="11" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
              )}
              <line x1="232" y1="11" x2="560" y2="11" stroke="rgba(255,255,255,0.22)" strokeWidth="3" strokeLinecap="round" />
              <rect x="223" y="3" width="5" height="16" rx="2.5" fill="#fff" />
            </svg>
          </div>
        </div>
      </motion.div>
      <span className="absolute bottom-3 left-4 text-[11.5px] font-semibold text-white/70">Live preview</span>
    </div>
  );
}
