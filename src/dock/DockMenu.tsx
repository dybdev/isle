import { motion } from 'motion/react';
import { CheckCircleIcon } from '@solar-icons/react/linear';
import { forwardRef, useEffect, useImperativeHandle, useRef, type KeyboardEvent } from 'react';

export type MenuEntry =
  | { kind: 'item'; label: string; onSelect: () => void; onContextMenu?: () => void; checked?: boolean; danger?: boolean; hint?: string }
  | { kind: 'header'; label: string }
  | { kind: 'sep' };

interface Props {
  /** Centre x of the item the menu belongs to. */
  x: number;
  /** Distance from the bottom of the window to the menu's bottom edge. */
  bottom: number;
  entries: MenuEntry[];
  label?: string;
  focusOnOpen?: boolean;
  onClose: (restoreFocus?: boolean) => void;
}

const WIDTH = 228;

/** Dark context menu that opens above the dock. */
export const DockMenu = forwardRef<HTMLDivElement, Props>(function DockMenu({ x, bottom, entries, label = 'Dock actions', focusOnOpen, onClose }, ref) {
  const menu = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => menu.current!, []);
  const width = Math.min(WIDTH, window.innerWidth - 16);
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, x - width / 2));
  useEffect(() => {
    if (focusOnOpen) menu.current?.querySelector('button')?.focus();
  }, [focusOnOpen]);

  const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll('button'));
    if (!items.length) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Home') items[0].focus();
    else if (e.key === 'End') items.at(-1)?.focus();
    else if (e.key === 'ArrowDown') items[(current + 1) % items.length].focus();
    else items[(Math.max(current, 0) + items.length - 1) % items.length].focus();
  };

  return (
    <motion.div
      ref={menu}
      role="menu"
      aria-label={label}
      className="pointer-events-auto fixed z-20 overflow-y-auto overscroll-contain rounded-xl border border-white/12 bg-[rgba(24,24,28,0.98)] p-1 text-[13px] shadow-[0_14px_40px_rgba(0,0,0,0.5)] [scrollbar-color:#62626b_transparent] [scrollbar-width:thin]"
      style={{ left, bottom, width, maxHeight: `min(360px, calc(100vh - ${bottom + 8}px))` }}
      initial={{ opacity: 0, y: 6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleKey}
    >
      {entries.map((e, i) =>
        e.kind === 'sep' ? (
          <div key={i} role="separator" className="mx-2 my-1 h-px bg-white/10" />
        ) : e.kind === 'header' ? (
          <div key={i} className="truncate px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-white/65">
            {e.label}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={e.checked}
            tabIndex={focusOnOpen ? -1 : undefined}
            onContextMenu={e.onContextMenu && ((event) => {
              event.preventDefault();
              e.onContextMenu?.();
            })}
            onKeyDown={e.onContextMenu && ((event) => {
              if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
              event.preventDefault();
              e.onContextMenu?.();
            })}
            onClick={() => {
              e.onSelect();
              onClose();
            }}
            className={`flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left font-medium transition-colors focus-visible:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-200 ${
              e.danger ? 'text-red-300 hover:bg-red-500/20' : 'text-white/90 hover:bg-white/10'
            }`}
          >
            <span className="min-w-0 flex-1 truncate">{e.label}</span>
            {e.hint && <span className="shrink-0 text-[11px] text-white/65">{e.hint}</span>}
            {e.checked !== undefined && (
              <CheckCircleIcon size={15} className={`shrink-0 transition-opacity ${e.checked ? 'text-sky-300 opacity-100' : 'opacity-0'}`} />
            )}
          </button>
        ),
      )}
    </motion.div>
  );
});
