import { AlarmIcon, CheckCircleIcon, ChecklistMinimalisticIcon, TrashBinMinimalisticIcon } from '@solar-icons/react/linear';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { DUE_PRESETS, addReminder, formatDue, removeReminder, sortReminders, toggleReminder, useReminders } from '../../../lib/reminders';
import { textFieldProps } from '../../../hooks/useIsland';
import { Empty } from './common';

/** Add-and-list reminders. Used by the island tab and (larger) the settings window. */
export function RemindersList({ now, inIsland = true }: { now: Date; inIsland?: boolean }) {
  const reminders = sortReminders(useReminders());
  const [text, setText] = useState('');
  const [preset, setPreset] = useState(0);

  const submit = () => {
    if (!text.trim()) return;
    addReminder(text, DUE_PRESETS[preset].at(new Date()));
    setText('');
    setPreset(0);
  };

  return (
    <div className="flex h-full flex-col gap-2">
      <form
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-[12px] bg-white/[0.08] pr-1 pl-3 focus-within:bg-white/[0.12]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <ChecklistMinimalisticIcon size={16} className="shrink-0 text-white/55" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a reminder…"
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] font-medium text-white outline-none placeholder:text-white/40"
          {...(inIsland ? textFieldProps : {})}
        />
        <button
          type="button"
          onClick={() => setPreset((p) => (p + 1) % DUE_PRESETS.length)}
          title="When to remind you (click to change)"
          className="flex h-7 shrink-0 items-center gap-1 rounded-[9px] bg-white/[0.08] px-2 text-[11.5px] font-semibold text-white/75 hover:bg-white/[0.14]"
        >
          <AlarmIcon size={13} />
          {DUE_PRESETS[preset].label}
        </button>
        <button type="submit" disabled={!text.trim()} className="h-7 shrink-0 rounded-[9px] bg-white px-2.5 text-[12px] font-bold text-black disabled:opacity-30">
          Add
        </button>
      </form>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        {reminders.length === 0 && <Empty icon={<ChecklistMinimalisticIcon size={30} />} title="No reminders" hint="Type one above. Pick a time and the island reminds you." />}
        <AnimatePresence initial={false}>
          {reminders.map((r) => (
            <motion.div
              key={r.id}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 30 }}
              className="group flex items-center gap-2.5 rounded-[12px] px-2 py-1.5 hover:bg-white/[0.05]"
            >
              <button type="button" aria-label={r.done ? 'Mark as not done' : 'Mark as done'} onClick={() => toggleReminder(r.id)} className="grid size-5 shrink-0 place-items-center">
                {r.done ? <CheckCircleIcon size={20} className="text-(--accent)" /> : <span className="size-[18px] rounded-full border-[1.5px] border-white/50" />}
              </button>
              <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${r.done ? 'text-white/40 line-through' : 'text-white/90'}`}>{r.text}</span>
              {r.due && !r.done && (
                <span className={`shrink-0 text-[11.5px] font-semibold ${r.due < now.getTime() ? 'text-red-300' : 'text-white/45'}`}>{formatDue(r.due, now.getTime())}</span>
              )}
              <button
                type="button"
                aria-label="Delete"
                onClick={() => removeReminder(r.id)}
                className="hidden size-6 shrink-0 place-items-center rounded-[8px] text-white/55 hover:bg-white/[0.1] hover:text-white group-hover:grid"
              >
                <TrashBinMinimalisticIcon size={14} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function RemindersPanel({ now }: { now: Date }) {
  return (
    <div className="h-full px-4 pt-0.5 pb-3">
      <RemindersList now={now} />
    </div>
  );
}
