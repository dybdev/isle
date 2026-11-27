import { AnimatePresence, motion, useSpring, useTransform, type MotionValue } from 'motion/react';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useIcon } from './useDock';

/** Resting icon size and the size right under the cursor (px). */
export const ICON = 46;
export const ICON_MAX = 74;
/** Horizontal distance over which magnification falls off. */
const RANGE = 150;

interface Props {
  mouseX: MotionValue<number>;
  magnify: boolean;
  label: string;
  /** Icon source for the backend (`dockIcon`); ignored when `art` is given. */
  iconSource?: string | null;
  /** Custom artwork instead of a fetched icon. */
  art?: ReactNode;
  running?: boolean;
  active?: boolean;
  bouncing?: boolean;
  onClick: () => void;
  onContextMenu?: (anchorX: number) => void;
}

/** One dock tile: magnifies with cursor distance, bounces while launching, dot when running. */
export function DockItem({ mouseX, magnify, label, iconSource, art, running, active, bouncing, onClick, onContextMenu }: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState(false);
  const icon = useIcon(art ? null : (iconSource ?? null));

  const distance = useTransform(mouseX, (x) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !Number.isFinite(x)) return RANGE * 2;
    return x - (r.left + r.width / 2);
  });
  const target = useTransform(distance, [-RANGE, 0, RANGE], [ICON, magnify ? ICON_MAX : ICON, ICON]);
  const size = useSpring(target, { mass: 0.1, stiffness: 190, damping: 15 });

  const contextMenu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const r = ref.current?.getBoundingClientRect();
    if (r && onContextMenu) onContextMenu(r.left + r.width / 2);
  };

  return (
    <motion.button
      ref={ref}
      type="button"
      aria-label={label}
      aria-current={active || undefined}
      className="relative shrink-0 rounded-[24%] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-200"
      style={{ width: size, height: size }}
      onClick={onClick}
      onContextMenu={contextMenu}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      whileTap={{ filter: 'brightness(0.7)' }}
    >
      <motion.div
        className="size-full"
        animate={bouncing ? { y: [0, -18, 0] } : { y: 0 }}
        transition={bouncing ? { duration: 0.62, repeat: Infinity, ease: [0.3, 0, 0.4, 1] } : { type: 'spring', stiffness: 400, damping: 20 }}
      >
        {art ?? (icon ? <img src={icon} alt="" draggable={false} className="size-full object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.35)]" /> : <Placeholder label={label} />)}
      </motion.div>

      {/* A wider marker distinguishes the foreground app even without color. */}
      <span
        aria-hidden
        className={`absolute -bottom-[6px] left-1/2 h-1 -translate-x-1/2 rounded-full ${
          active ? 'w-4 bg-sky-200' : 'w-1 bg-white/65'
        } ${running ? 'opacity-100' : 'opacity-0'}`}
      />

      <AnimatePresence>
        {hover && (
          <motion.span
            className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/12 bg-[rgba(22,22,26,0.92)] px-2.5 py-1 text-[12px] font-semibold text-white/90 shadow-[0_6px_18px_rgba(0,0,0,0.4)]"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 2, transition: { duration: 0.1 } }}
            transition={{ duration: 0.14 }}
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

function Placeholder({ label }: { label: string }) {
  return (
    <span className="grid size-full place-items-center rounded-[24%] border border-white/12 bg-gradient-to-b from-white/18 to-white/6 text-[40%] font-bold text-white/80">
      {label.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Start button artwork: four rounded tiles on a dark glass squircle. */
export function StartArt() {
  return (
    <svg viewBox="0 0 64 64" className="size-full drop-shadow-[0_3px_6px_rgba(0,0,0,0.35)]" aria-hidden>
      <defs>
        <linearGradient id="start-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2b2d36" />
          <stop offset="1" stopColor="#15161b" />
        </linearGradient>
        <linearGradient id="start-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8fd3ff" />
          <stop offset="1" stopColor="#7a6bff" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#start-bg)" stroke="rgba(255,255,255,0.14)" />
      {[
        [17, 17],
        [34, 17],
        [17, 34],
        [34, 34],
      ].map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="13" height="13" rx="4" fill="url(#start-tile)" />
      ))}
    </svg>
  );
}
