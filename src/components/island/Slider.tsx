import { motion, useTransform, type MotionValue } from 'motion/react';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { setGrabbing } from '../../hooks/useIsland';

interface SliderProps {
  /** 0..1. The parent can drive it every frame; the slider writes to it while dragging. */
  value: MotionValue<number>;
  label: string;
  /** Every pointer move while dragging (and on press). */
  onScrub?: (fraction: number) => void;
  /** Pointer released, or a keyboard step. */
  onCommit: (fraction: number) => void;
  onDragChange?: (dragging: boolean) => void;
  disabled?: boolean;
  /** Capsule thumb size [width, height] in px. */
  thumb?: [number, number];
  /** Track thickness in px. */
  track?: number;
  /** CSS colour of the filled part. */
  fill?: string;
  className?: string;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const thumbSpring = { type: 'spring', stiffness: 560, damping: 30, mass: 0.7 } as const;

/**
 * iOS-style slider: a thick rounded track, a coloured fill up to the thumb and a white capsule
 * thumb that stays inside the track and swells while held. The fill and thumb follow a motion
 * value through transforms only, so dragging and playback never re-render React.
 */
export function Slider({
  value, label, onScrub, onCommit, onDragChange, disabled,
  thumb = [22, 14], track = 6, fill = '#fff', className = '',
}: SliderProps) {
  const root = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [drag, setDrag] = useState(false);
  const [tw, th] = thumb;

  // The thumb centre travels from tw/2 to (width - tw/2), like iOS, so it never overhangs.
  const thumbX = useTransform(value, (v) => `translateX(calc(${clamp(v) * 100}cqw - ${clamp(v) * tw}px))`);
  const fillX = useTransform(value, (v) => `translateX(calc(${(clamp(v) - 1) * 100}cqw + ${tw / 2 - clamp(v) * tw}px))`);

  const fractionAt = (clientX: number) => {
    const r = root.current!.getBoundingClientRect();
    const span = r.width - tw;
    return span > 0 ? clamp((clientX - r.left - tw / 2) / span) : 0;
  };

  const setDragging = (on: boolean) => {
    dragging.current = on;
    setDrag(on);
    setGrabbing(on);
    onDragChange?.(on);
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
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
    setDragging(false);
    onCommit(f);
  };

  const cancel = () => {
    if (dragging.current) setDragging(false);
  };

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.05 : 0;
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
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamp(value.get()) * 100)}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      className={`group relative flex touch-none items-center outline-none [container-type:inline-size] ${disabled ? 'opacity-50' : 'cursor-pointer'} ${className}`}
      style={{ height: Math.max(20, th + 6) }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={key}
    >
      {/* Track + fill */}
      <div className="relative w-full overflow-hidden rounded-full bg-white/[0.16]" style={{ height: track }}>
        <motion.div className="absolute inset-0 rounded-full" style={{ background: fill, transform: fillX }} />
      </div>

      {/* Capsule thumb */}
      <motion.div aria-hidden className="pointer-events-none absolute top-1/2 left-0" style={{ transform: thumbX }}>
        <motion.span
          className="block -translate-y-1/2 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.35),0_3px_10px_rgba(0,0,0,0.35)] ring-[0.5px] ring-black/10 group-focus-visible:ring-2 group-focus-visible:ring-white/60"
          style={{ width: tw, height: th }}
          initial={false}
          animate={{ scale: drag ? 1.28 : 1, opacity: drag ? 0.92 : 1 }}
          transition={thumbSpring}
        />
      </motion.div>
    </div>
  );
}
