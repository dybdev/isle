import { motion } from 'motion/react';
import { useId, type ReactNode } from 'react';

/** iOS-style switch. */
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200 ${checked ? 'bg-emerald-400' : 'bg-white/[0.16]'}`}
    >
      <motion.span
        className="absolute top-[3px] left-[3px] block size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
        animate={{ x: checked ? 18 : 0 }}
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
      />
    </button>
  );
}

/** Pill segmented control with a sliding highlight. */
export function Segmented<T extends string | number>({
  value, options, onChange, size = 'md',
}: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md' }) {
  const id = useId();
  return (
    <div role="radiogroup" className="flex flex-wrap gap-0.5 rounded-full bg-white/[0.08] p-0.5">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(o.value)}
            className={`relative rounded-full font-semibold transition-colors ${
              size === 'sm' ? 'h-[22px] min-w-[44px] px-2.5 text-[11px]' : 'h-[30px] min-w-[64px] px-3.5 text-[12.5px]'
            } ${selected ? 'text-black' : 'text-white/65 hover:text-white'}`}
          >
            {selected && (
              <motion.span layoutId={`seg-${id}`} className="absolute inset-0 rounded-full bg-white" transition={{ type: 'spring', stiffness: 520, damping: 36 }} />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
