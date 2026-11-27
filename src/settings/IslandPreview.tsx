import { PauseIcon, SkipNextIcon, SkipPreviousIcon } from '@solar-icons/react/bold';
import { MusicNoteIcon } from '@solar-icons/react/linear';
import { motion } from 'motion/react';
import { useState, type CSSProperties } from 'react';
import type { Settings } from '../lib/settings';
import { HIDDEN_ISLAND, NOTCH, SIZES, notchPath } from '../components/island/shared';
import { PANEL_META, splitPanels } from '../components/island/ExpandedView';
import { Segmented } from '../components/ui';

const SURFACE: Record<Settings['surface'], string> = {
  black: '#000',
  graphite: '#1c1c20',
  glass: 'rgba(10,10,14,0.3)',
  tinted: 'color-mix(in oklab, var(--accent) 26%, #060607)',
};

const PREVIEW_STATES = [
  { value: 'expanded', label: 'Expanded' },
  { value: 'idle', label: 'Idle' },
  { value: 'hidden', label: 'Hidden' },
] as const;

/** Live preview of the island with the current appearance settings. */
export function IslandPreview({ settings }: { settings: Settings }) {
  const [view, setView] = useState<(typeof PREVIEW_STATES)[number]['value']>('expanded');
  const notch = settings.style === 'notch';
  const accent = settings.accent === 'auto' ? '#f0a35e' : settings.accent;
  const scale = 0.78;
  const hidden = view === 'hidden';
  const cue = HIDDEN_ISLAND[settings.style];
  const size = hidden ? cue : SIZES[view];
  const { width: w, height: h } = size;
  const r = hidden ? cue.radius : Math.max(6, (notch ? NOTCH[view].radius : size.radius) * settings.roundness);
  const f = hidden ? cue.flare : notch ? NOTCH[view].flare : 0;
  const { direct, more } = splitPanels(settings.panels);
  const wavePath = Array.from({ length: 56 }, (_, i) => `${i === 0 ? 'M' : 'L'}${i * 4} ${11 + Math.sin(i * 1.05) * 3.2}`).join(' ');

  return (
    <div
      className="relative mb-6 flex h-[250px] items-start justify-center overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#2b3a67,#6c3f73_45%,#c56b5a)]"
      style={{ '--accent': accent } as CSSProperties}
    >
      <motion.div
        layout
        className="relative shrink-0 origin-top"
        style={{
          width: w + 2 * f,
          height: h,
          scale,
          marginTop: hidden ? cue.top : notch ? 0 : 8,
          clipPath: notch ? `path('${notchPath(w, h, r, f)}')` : undefined,
          borderRadius: notch ? 0 : r,
          background: hidden ? '#17171b' : SURFACE[settings.surface],
          border: !notch && settings.surface !== 'black' ? '1px solid rgba(255,255,255,0.12)' : undefined,
          filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.4))',
          backdropFilter: !hidden && settings.surface === 'glass' ? 'blur(14px) saturate(1.9)' : undefined,
          boxShadow:
            !hidden && settings.surface === 'glass' && !notch
              ? 'inset 0 1px 0.5px rgba(255,255,255,0.55), inset 0 -1px 1px rgba(255,255,255,0.2), inset 0 0 0 1px rgba(255,255,255,0.13)'
              : undefined,
        }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      >
        {view === 'expanded' && <div aria-hidden className="absolute inset-y-0 text-white" style={{ left: f, right: f }}>
          {/* tab row */}
          <div className="flex h-[42px] items-center justify-center gap-1 pt-1.5 text-white/50">
            {direct.map((id) => {
              const { Icon } = PANEL_META[id];
              return <span key={id} className={`grid h-[30px] w-[34px] place-items-center ${id === 'music' ? 'text-white' : ''}`}><Icon size={18} /></span>;
            })}
            {more.length > 0 && <span className="px-2 text-[12px] font-semibold">More</span>}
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
        </div>}
        {view === 'idle' && (
          <div aria-hidden className="absolute inset-y-0 flex items-center justify-between px-3.5" style={{ left: f, right: f }}>
            <span className="text-[12.5px] font-semibold tabular-nums text-white/90">9:41</span>
            <span className="size-1.5 rounded-full bg-white/45" />
          </div>
        )}
        {hidden && (
          <div aria-hidden className="absolute inset-0 flex items-center justify-center gap-1">
            <span className="size-1 rounded-full bg-white/85" />
            <span className="size-1 rounded-full bg-white/85" />
            <span className="size-1 rounded-full bg-white/85" />
          </div>
        )}
      </motion.div>
      <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-3 rounded-lg bg-black/50 px-2.5 py-1.5 text-white">
        <span className="text-[12px] font-semibold">Island preview</span>
        <Segmented label="Island preview state" size="sm" value={view} options={PREVIEW_STATES} onChange={setView} />
      </div>
    </div>
  );
}
