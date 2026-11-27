import { motion } from 'motion/react';
import type { ReactNode } from 'react';

/** iOS-style switch. */
export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-60 ${checked ? 'bg-emerald-400' : 'bg-white/[0.16]'}`}
    >
      <motion.span
        className="absolute top-[3px] left-[3px] block size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
        animate={{ x: checked ? 18 : 0 }}
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
      />
    </button>
  );
}

/** Pill segmented control with a single keyboard tab stop. */
export function Segmented<T extends string | number>({
  value, options, onChange, label, size = 'md',
}: { value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-0.5 rounded-full bg-white/[0.08] p-0.5">
      {options.map((o, index) => {
        const selected = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(event) => {
              let next: number;
              switch (event.key) {
                case 'ArrowRight':
                case 'ArrowDown':
                  next = (index + 1) % options.length;
                  break;
                case 'ArrowLeft':
                case 'ArrowUp':
                  next = (index + options.length - 1) % options.length;
                  break;
                case 'Home':
                  next = 0;
                  break;
                case 'End':
                  next = options.length - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              onChange(options[next].value);
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            }}
            className={`relative rounded-full font-semibold transition-colors ${
              size === 'sm' ? 'h-[22px] min-w-[44px] px-2.5 text-[11px]' : 'h-[30px] min-w-[64px] px-3.5 text-[12.5px]'
            } ${selected ? 'bg-white text-black' : 'text-white/65 hover:text-white'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
