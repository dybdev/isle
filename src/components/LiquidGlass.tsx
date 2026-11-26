import { motion, useAnimationFrame, type MotionValue } from 'motion/react';
import { useEffect, useId, useRef } from 'react';
import { isTauri, native, type Backdrop } from '../lib/native';

interface Props {
  /** Stream the screen behind and show the glass (off while hidden or in fullscreen). */
  active: boolean;
  /** Outline for the specular rim when the shape isn't a rounded rectangle (the notch). */
  rimPath?: MotionValue<string>;
  /** Darkening behind the content, for legibility on bright wallpapers. */
  tint?: number;
  className?: string;
}

/**
 * Liquid glass: what's behind the overlay, blurred and saturated, with a sharper magnified copy
 * around the edges (the "thick glass" refraction), a soft top gloss and a bright specular rim.
 * Fills its parent; the parent's border-radius or clip-path gives the shape.
 *
 * In Tauri the picture behind comes from the backend (`<label>://backdrop`, ~20 fps). In a plain
 * browser the page itself is behind, so CSS backdrop-filter stands in.
 */
export function LiquidGlass({ active, rimPath, tint = 0.3, className = '' }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const latest = useRef<Backdrop | null>(null);
  const gradId = useId();

  // Stream the backdrop while active. Images are decoded before they're swapped in, so frames
  // never flash blank.
  useEffect(() => {
    if (!isTauri) return;
    void native.setGlass(active);
    if (!active) return;
    let pending = 0;
    const off = native.onBackdrop((b) => {
      const ticket = ++pending;
      const img = new Image();
      img.src = b.url;
      img
        .decode()
        .then(() => {
          if (ticket !== pending) return; // a newer frame already arrived
          latest.current = b;
          for (const el of [base.current, lens.current]) {
            if (!el) continue;
            el.style.backgroundImage = `url("${b.url}")`;
            el.style.width = `${b.w}px`;
            el.style.height = `${b.h}px`;
          }
        })
        .catch(() => {});
    });
    return () => {
      off();
      void native.setGlass(false);
    };
  }, [active]);

  // Keep the captured picture pinned to the screen while the shape moves and resizes.
  useAnimationFrame(() => {
    const b = latest.current;
    const r = root.current?.getBoundingClientRect();
    if (!b || !r) return;
    const t = `translate(${b.x - r.left}px, ${b.y - r.top}px)`;
    if (base.current) base.current.style.transform = t;
    if (lens.current) lens.current.style.transform = `${t} scale(1.06)`;
  });

  return (
    <div ref={root} aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} style={{ borderRadius: 'inherit' }}>
      {isTauri ? (
        <>
          <div ref={base} className="absolute top-0 left-0 bg-cover bg-no-repeat" style={{ filter: 'blur(14px) saturate(1.9) brightness(1.06)' }} />
          {/* Edge refraction: a crisper, slightly magnified copy only near the rim. */}
          <div
            className="absolute inset-0"
            style={{
              maskImage:
                'linear-gradient(to right, #000, transparent 16px, transparent calc(100% - 16px), #000), linear-gradient(to bottom, #000, transparent 14px, transparent calc(100% - 14px), #000)',
              opacity: 0.75,
            }}
          >
            <div ref={lens} className="absolute top-0 left-0 origin-center bg-cover bg-no-repeat" style={{ filter: 'blur(4px) saturate(2.1) brightness(1.12)' }} />
          </div>
        </>
      ) : (
        <div className="absolute inset-0" style={{ backdropFilter: 'blur(14px) saturate(1.9) brightness(1.06)' }} />
      )}

      {/* Legibility tint and a soft gloss from the top-left. */}
      <div className="absolute inset-0" style={{ background: `rgba(8,8,12,${tint})` }} />
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(155deg, rgba(255,255,255,0.16), rgba(255,255,255,0.04) 32%, transparent 55%, rgba(255,255,255,0.05))' }}
      />

      {/* Specular rim: follows the notch outline when given, else the rounded box. */}
      {rimPath ? (
        <svg className="absolute inset-0 size-full overflow-visible">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="rgba(255,255,255,0.18)" />
              <stop offset="0.6" stopColor="rgba(255,255,255,0.22)" />
              <stop offset="1" stopColor="rgba(255,255,255,0.6)" />
            </linearGradient>
          </defs>
          <motion.path d={rimPath} fill="none" stroke={`url(#${gradId})`} strokeWidth={2.5} />
        </svg>
      ) : (
        <div
          className="absolute inset-0"
          style={{
            borderRadius: 'inherit',
            boxShadow:
              'inset 0 1px 0.5px rgba(255,255,255,0.55), inset 0 -1px 1px rgba(255,255,255,0.2), inset 0 0 0 1px rgba(255,255,255,0.13), inset 0 0 22px rgba(255,255,255,0.05)',
          }}
        />
      )}
    </div>
  );
}
