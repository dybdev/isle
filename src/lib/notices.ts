/**
 * Isle's own notification feed: reminders coming due, charger and battery changes, track
 * changes. Shown as a banner on the island and kept in the Notifications tab.
 */
import { createStore } from './store';

export type NoticeKind = 'reminder' | 'power' | 'media' | 'info' | 'app' | 'agent';

export interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  time: number;
  read: boolean;
  /** Source app name for Windows notifications and agents. */
  app?: string;
  /** Windows app id, for its icon. */
  aumid?: string;
  /** For agents: "done" or "attention". */
  tone?: 'done' | 'attention';
}

const MAX = 80;

const store = createStore<Notice[]>('isle.notices.v1', (raw) =>
  Array.isArray(raw) ? (raw as Notice[]).filter((n) => n && typeof n.title === 'string') : [],
);

export const useNotices = store.use;

export function pushNotice(
  kind: NoticeKind,
  title: string,
  body = '',
  extra: Partial<Pick<Notice, 'id' | 'time' | 'app' | 'aumid' | 'tone' | 'read'>> = {},
) {
  const notice: Notice = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind,
    title,
    body,
    time: Date.now(),
    read: false,
    ...extra,
  };
  store.set((list) => (list.some((n) => n.id === notice.id) ? list : [notice, ...list].sort((a, b) => b.time - a.time).slice(0, MAX)));
  return notice;
}

export function dismissGroup(key: string) {
  store.set((list) => list.filter((n) => groupKey(n) !== key));
}

/** Notifications stack by source: each app, each agent, then Isle's own. */
export function groupKey(n: Notice): string {
  return n.kind === 'app' || n.kind === 'agent' ? `${n.kind}:${n.app ?? ''}` : 'isle';
}

export function markAllRead() {
  store.set((list) => (list.some((n) => !n.read) ? list.map((n) => ({ ...n, read: true })) : list));
}

export function dismissNotice(id: string) {
  store.set((list) => list.filter((n) => n.id !== id));
}

export function clearNotices() {
  store.set([]);
}

export function timeAgo(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
