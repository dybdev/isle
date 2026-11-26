/** Reminders / to-dos, shared by the island (tab + widget) and the settings window. */
import { createStore } from './store';

export interface Reminder {
  id: string;
  text: string;
  /** Unix ms; the island notifies at this time. */
  due: number | null;
  done: boolean;
  /** Already announced on the island. */
  notified: boolean;
  created: number;
}

const store = createStore<Reminder[]>('isle.reminders.v1', (raw) =>
  Array.isArray(raw) ? (raw as Reminder[]).filter((r) => r && typeof r.text === 'string' && typeof r.id === 'string') : [],
);

export const useReminders = store.use;
export const getReminders = store.get;

export function addReminder(text: string, due: number | null) {
  const t = text.trim();
  if (!t) return;
  store.set((list) => [
    ...list,
    { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: t, due, done: false, notified: false, created: Date.now() },
  ]);
}

export function toggleReminder(id: string) {
  store.set((list) => list.map((r) => (r.id === id ? { ...r, done: !r.done } : r)));
}

export function removeReminder(id: string) {
  store.set((list) => list.filter((r) => r.id !== id));
}

export function markNotified(id: string) {
  store.set((list) => list.map((r) => (r.id === id ? { ...r, notified: true } : r)));
}

export function clearDone() {
  store.set((list) => list.filter((r) => !r.done));
}

/** Open reminders first (soonest due first), then done ones. */
export function sortReminders(list: Reminder[]): Reminder[] {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return (a.due ?? Number.MAX_SAFE_INTEGER) - (b.due ?? Number.MAX_SAFE_INTEGER) || a.created - b.created;
  });
}

export function formatDue(due: number, now = Date.now()): string {
  const d = new Date(due);
  const today = new Date(now);
  const sameDay = d.toDateString() === today.toDateString();
  const tomorrow = new Date(now + 86_400_000).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (due < now) return `Overdue · ${time}`;
  if (sameDay) return `Today ${time}`;
  if (tomorrow) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

/** Quick due-time presets for the add form. */
export const DUE_PRESETS: { label: string; at: (now: Date) => number | null }[] = [
  { label: 'No time', at: () => null },
  { label: 'In 15 min', at: (n) => n.getTime() + 15 * 60_000 },
  { label: 'In 1 hour', at: (n) => n.getTime() + 60 * 60_000 },
  { label: 'Tonight', at: (n) => new Date(n.getFullYear(), n.getMonth(), n.getDate(), 20, 0).getTime() },
  { label: 'Tomorrow 9:00', at: (n) => new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 9, 0).getTime() },
];
