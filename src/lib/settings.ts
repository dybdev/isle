/**
 * Island settings, shared by the island and the settings window.
 * Read with `useSettings()`, change with `updateSettings()`.
 */
import { createStore, isBool, isNum, isStr, pick } from './store';
import { isTauri } from './native';

export type IslandStyle = 'island' | 'notch';
export type Surface = 'black' | 'graphite' | 'tinted' | 'glass';
export type ProgressStyle = 'wave' | 'line';
export type PanelId = 'music' | 'widgets' | 'launcher' | 'notifications' | 'controls' | 'agents' | 'reminders';

export interface Agent {
  id: string;
  name: string;
  /** Matched against running apps' names and exe paths (case-insensitive). */
  match: string;
}

export interface Settings {
  /** Floating pill below the screen edge, or a notch fused to the top edge. */
  style: IslandStyle;
  /** Hide after this long without activity; 0 keeps it on screen. */
  hideAfterMs: 0 | 3000 | 4000 | 5000;
  surface: Surface;
  /** 'auto' follows the album art; otherwise a CSS colour. */
  accent: string;
  progress: ProgressStyle;
  /** Corner roundness, 0.4 (squarer) to 1 (fully round). */
  roundness: number;
  /** Tabs shown in the open island, in order. */
  panels: PanelId[];
  /** Tab the island opens on. */
  lastPanel: PanelId;
  weatherCity: string;
  worldClock: { label: string; timeZone: string };
  notify: { reminders: boolean; power: boolean; media: boolean; windows: boolean; agentDone: boolean; agentInput: boolean };
  /** Optional token budgets for the agent usage bars (0 = none). */
  agentBudget: { block: number; week: number };
  agents: Agent[];
  /** Keep the island and dock hidden while a game is in front, plus extra apps by exe name. */
  gaming: { hide: boolean; apps: string[] };
  /** Set once liquid glass has been switched on by default (so a later choice sticks). */
  glassIntro: boolean;
}

export const HIDE_OPTIONS: Settings['hideAfterMs'][] = [0, 3000, 4000, 5000];
export const ALL_PANELS: PanelId[] = ['music', 'widgets', 'launcher', 'notifications', 'controls', 'agents', 'reminders'];
export const ACCENTS = ['auto', '#7dd3fc', '#a78bfa', '#f472b6', '#fb923c', '#facc15', '#4ade80'];

const DEFAULT_AGENTS: Agent[] = [
  { id: 'claude', name: 'Claude', match: 'claude' },
  { id: 'chatgpt', name: 'ChatGPT', match: 'chatgpt' },
  { id: 'copilot', name: 'Copilot', match: 'copilot' },
];

const DEFAULTS: Settings = {
  style: 'island',
  hideAfterMs: 4000,
  surface: 'glass',
  accent: 'auto',
  progress: 'wave',
  roundness: 1,
  panels: ALL_PANELS,
  lastPanel: 'music',
  weatherCity: '',
  worldClock: { label: 'Tokyo', timeZone: 'Asia/Tokyo' },
  notify: { reminders: true, power: true, media: false, windows: true, agentDone: true, agentInput: true },
  agentBudget: { block: 0, week: 0 },
  gaming: { hide: true, apps: [] },
  agents: DEFAULT_AGENTS,
  glassIntro: true,
};

function oneOf<T extends string | number>(list: readonly T[]) {
  return (v: unknown): v is T => list.includes(v as T);
}

function parse(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const panels = Array.isArray(s.panels) ? (s.panels.filter(oneOf(ALL_PANELS)) as PanelId[]) : DEFAULTS.panels;
  const wc = (s.worldClock ?? {}) as Record<string, unknown>;
  const nt = (s.notify ?? {}) as Record<string, unknown>;
  const next: Settings = {
    style: pick(s.style, oneOf(['island', 'notch'] as const), DEFAULTS.style),
    hideAfterMs: pick(s.hideAfterMs, oneOf(HIDE_OPTIONS), DEFAULTS.hideAfterMs),
    surface: pick(s.surface, oneOf(['black', 'graphite', 'tinted', 'glass'] as const), DEFAULTS.surface),
    accent: pick(s.accent, isStr, DEFAULTS.accent),
    progress: pick(s.progress, oneOf(['wave', 'line'] as const), DEFAULTS.progress),
    roundness: Math.min(1, Math.max(0.4, pick(s.roundness, isNum, DEFAULTS.roundness))),
    panels: panels.length ? panels : ['music'],
    lastPanel: pick(s.lastPanel, oneOf(ALL_PANELS), DEFAULTS.lastPanel),
    weatherCity: pick(s.weatherCity, isStr, DEFAULTS.weatherCity),
    worldClock: {
      label: pick(wc.label, isStr, DEFAULTS.worldClock.label),
      timeZone: pick(wc.timeZone, isStr, DEFAULTS.worldClock.timeZone),
    },
    notify: {
      reminders: pick(nt.reminders, isBool, DEFAULTS.notify.reminders),
      power: pick(nt.power, isBool, DEFAULTS.notify.power),
      media: pick(nt.media, isBool, DEFAULTS.notify.media),
      windows: pick(nt.windows, isBool, DEFAULTS.notify.windows),
      agentDone: pick(nt.agentDone, isBool, DEFAULTS.notify.agentDone),
      agentInput: pick(nt.agentInput, isBool, DEFAULTS.notify.agentInput),
    },
    gaming: {
      hide: pick(((s.gaming ?? {}) as Record<string, unknown>).hide, isBool, true),
      apps: Array.isArray(((s.gaming ?? {}) as Record<string, unknown>).apps)
        ? (((s.gaming as Record<string, unknown>).apps as unknown[]).filter(isStr) as string[])
        : [],
    },
    agentBudget: {
      block: Math.max(0, pick(((s.agentBudget ?? {}) as Record<string, unknown>).block, isNum, 0)),
      week: Math.max(0, pick(((s.agentBudget ?? {}) as Record<string, unknown>).week, isNum, 0)),
    },
    agents: Array.isArray(s.agents) ? (s.agents as Agent[]).filter((a) => a && isStr(a.name) && isStr(a.match)) : DEFAULTS.agents,
    glassIntro: true,
  };
  // Liquid glass arrived after these settings were saved: switch it on once.
  if (s.glassIntro !== true) next.surface = 'glass';
  // Browser preview only: `?style=notch`, `?hide=0`, `?surface=…`, `?progress=line`.
  if (!isTauri) {
    const q = new URLSearchParams(window.location.search);
    if (q.get('style') === 'notch' || q.get('style') === 'island') next.style = q.get('style') as IslandStyle;
    const hide = Number(q.get('hide'));
    if (q.has('hide') && HIDE_OPTIONS.includes(hide as Settings['hideAfterMs'])) next.hideAfterMs = hide as Settings['hideAfterMs'];
    const surface = q.get('surface');
    if (surface && oneOf(['black', 'graphite', 'tinted', 'glass'] as const)(surface)) next.surface = surface;
    if (q.get('progress') === 'line') next.progress = 'line';
  }
  return next;
}

const store = createStore<Settings>('isle.settings.v1', parse);

export const useSettings = store.use;
export const getSettings = store.get;
export function updateSettings(patch: Partial<Settings>) {
  store.set((s) => ({ ...s, ...patch }));
}
