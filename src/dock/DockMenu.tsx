import { motion } from 'motion/react';
import { CheckCircleIcon } from '@solar-icons/react/linear';
import { forwardRef } from 'react';

export type MenuEntry =
  | { kind: 'item'; label: string; onSelect: () => void; checked?: boolean; danger?: boolean; hint?: string }
  | { kind: 'header'; label: string }
  | { kind: 'sep' };

interface Props {
  /** Centre x of the item the menu belongs to. */
  x: number;
  /** Distance from the bottom of the window to the menu's bottom edge. */
  bottom: number;
  entries: MenuEntry[];
  onClose: () => void;
}

const WIDTH = 228;

/** Dark context menu that opens above the dock. */
export const DockMenu = forwardRef<HTMLDivElement, Props>(function DockMenu({ x, bottom, entries, onClose }, ref) {
  const left = Math.max(8, Math.min(window.innerWidth - WIDTH - 8, x - WIDTH / 2));
  return (
    <motion.div
      ref={ref}
      role="menu"
      className="pointer-events-auto fixed z-20 rounded-xl border border-white/12 bg-[rgba(24,24,28,0.96)] p-1 text-[12.5px] shadow-[0_14px_40px_rgba(0,0,0,0.5)]"
      style={{ left, bottom, width: WIDTH }}
      initial={{ opacity: 0, y: 6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((e, i) =>
        e.kind === 'sep' ? (
          <div key={i} className="mx-2 my-1 h-px bg-white/10" />
        ) : e.kind === 'header' ? (
          <div key={i} className="truncate px-2.5 pt-1.5 pb-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-white/40">
            {e.label}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            onClick={() => {
              e.onSelect();
              onClose();
            }}
            className={`flex h-7 w-full items-center gap-2 rounded-lg px-2.5 text-left font-medium transition-colors ${
              e.danger ? 'text-red-300 hover:bg-red-500/20' : 'text-white/90 hover:bg-white/10'
            }`}
          >
            <span className="min-w-0 flex-1 truncate">{e.label}</span>
            {e.hint && <span className="shrink-0 text-[11px] text-white/35">{e.hint}</span>}
            {e.checked !== undefined && (
              <CheckCircleIcon size={15} className={`shrink-0 transition-opacity ${e.checked ? 'text-sky-300 opacity-100' : 'opacity-0'}`} />
            )}
          </button>
        ),
      )}
    </motion.div>
  );
});
