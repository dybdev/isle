import { motion } from 'motion/react';
import type { ReactNode } from 'react';

/** Rounded-square icon button (hover and press states are squares, not circles). */
export function IconButton({
  label, onClick, disabled, size = 36, radius = 12, active, children,
}: { label: string; onClick: () => void; disabled?: boolean; size?: number; radius?: number; active?: boolean; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.88 }}
      transition={{ type: 'spring', stiffness: 600, damping: 30 }}
      className={`grid shrink-0 place-items-center text-white transition-colors disabled:pointer-events-none disabled:opacity-30 ${
        active ? 'bg-white/[0.16]' : 'hover:bg-white/[0.1] active:bg-white/[0.16]'
      }`}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      {children}
    </motion.button>
  );
}

/** Rounded card used by widgets and controls. */
export function Tile({ className = '', onClick, children, active }: { className?: string; onClick?: () => void; children: ReactNode; active?: boolean }) {
  const base = `rounded-[18px] transition-colors ${active ? 'bg-white text-black' : 'bg-white/[0.07] text-white'} ${className}`;
  return onClick ? (
    <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.97 }} className={`${base} text-left ${active ? '' : 'hover:bg-white/[0.11]'}`}>
      {children}
    </motion.button>
  ) : (
    <div className={base}>{children}</div>
  );
}

export function Empty({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
      <span className="text-white/35">{icon}</span>
      <span className="text-[13.5px] font-semibold text-white/85">{title}</span>
      {hint && <span className="max-w-[340px] text-[12px] leading-snug text-white/50">{hint}</span>}
      {action}
    </div>
  );
}
