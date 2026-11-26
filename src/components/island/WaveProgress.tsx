import { useAnimationFrame, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { setGrabbing } from '../../hooks/useIsland';

interface Props {
  /** 0..1, driven every frame by the player; written while dragging. */
  value: MotionValue<number>;
  /** The played part ripples like a sound wave while music plays; 'line' keeps it flat. */
  wave: boolean;
  playing: boolean;
  disabled?: boolean;
  onScrub?: (f: number) => void;
  onCommit: (f: number) => void;
  onDragChange?: (dragging: boolean) => void;
}

const HEIGHT = 22;
const MID = HEIGHT / 2;
const AMPLITUDE = 3.4;
const WAVELENGTH = 24;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Song-shaped progress: the elapsed part is a travelling sine wave, the rest a flat line, with
 * a tall rounded thumb. Drawn by setting SVG attributes each frame, so it never re-renders.
 */
export function WaveProgress({ value, wave, playing, disabled, onScrub, onCommit, onDragChange }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const played = useRef<SVGPathElement>(null);
  const rest = useRef<SVGLineElement>(null);
  const thumb = useRef<SVGRectElement>(null);
  const [width, setWidth] = useState(0);
  const phase = useRef(0);
  const amp = useRef(0);
  const dragging = useRef(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useAnimationFrame((_, delta) => {
    if (!width || !played.current || !rest.current || !thumb.current) return;
    const dt = Math.min(delta, 64) / 1000;
    // Ease the ripple in and out instead of popping when play/pause toggles.
    const targetAmp = wave && playing && !dragging.current ? AMPLITUDE : 0;
    amp.current += (targetAmp - amp.current) * Math.min(1, dt * 8);
    if (playing) phase.current = (phase.current + dt * 5.5) % (Math.PI * 2);

    const x = clamp(value.get()) * width;
    let d = `M0 ${MID}`;
    if (amp.current > 0.05) {
      for (let px = 2; px <= x; px += 2) {
        // Taper the wave near both ends so it meets the line and the thumb cleanly.
        const taper = Math.min(1, px / 10, (x - px) / 10);
        const y = MID + Math.sin((px / WAVELENGTH) * Math.PI * 2 - phase.current) * amp.current * Math.max(0, taper);
        d += ` L${px.toFixed(1)} ${y.toFixed(2)}`;
      }
    }
    d += ` L${x.toFixed(1)} ${MID}`;
    played.current.setAttribute('d', d);
    rest.current.setAttribute('x1', String(Math.min(width, x + 6)));
    thumb.current.setAttribute('x', String(x - 2.5));
  });

  const fractionAt = (clientX: number) => {
    const r = root.current!.getBoundingClientRect();
    return r.width > 0 ? clamp((clientX - r.left) / r.width) : 0;
  };

  const setDrag = (on: boolean) => {
    dragging.current = on;
    setActive(on);
    setGrabbing(on);
    onDragChange?.(on);
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag(true);
    const f = fractionAt(e.clientX);
    value.set(f);
    onScrub?.(f);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const f = fractionAt(e.clientX);
    value.set(f);
    onScrub?.(f);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const f = fractionAt(e.clientX);
    value.set(f);
    setDrag(false);
    onCommit(f);
  };
  const cancel = () => dragging.current && setDrag(false);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 0.02 : e.key === 'ArrowLeft' ? -0.02 : 0;
    if (!step || disabled) return;
    e.preventDefault();
    const f = clamp(value.get() + step);
    value.set(f);
    onCommit(f);
  };

  return (
    <div
      ref={root}
      role="slider"
      aria-label="Playback position"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamp(value.get()) * 100)}
      tabIndex={disabled ? -1 : 0}
      className={`relative w-full touch-none outline-none ${disabled ? 'opacity-50' : 'cursor-pointer'}`}
      style={{ height: HEIGHT }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={key}
    >
      <svg width={width} height={HEIGHT} className="block overflow-visible" aria-hidden>
        <line ref={rest} x1={0} y1={MID} x2={width} y2={MID} stroke="rgba(255,255,255,0.22)" strokeWidth={3} strokeLinecap="round" />
        <path ref={played} d={`M0 ${MID}`} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        <rect
          ref={thumb}
          x={-2.5}
          y={MID - (active ? 10 : 8)}
          width={5}
          height={active ? 20 : 16}
          rx={2.5}
          fill="#fff"
          style={{ transition: 'y 120ms, height 120ms', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }}
        />
      </svg>
    </div>
  );
}
