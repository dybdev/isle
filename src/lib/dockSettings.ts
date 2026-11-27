/**
 * Dock settings and pinned apps, shared by the dock and the settings window.
 * Read with `useDockSettings()`, change with `updateDockSettings()`.
 */
import type { DockPin } from './native';
import { createStore, isBool, pick } from './store';

export interface DockSettings {
  /** Slide away when not in use; touch the bottom edge to bring it back. */
  autoHide: boolean;
  /** Icons grow under the cursor. */
  magnify: boolean;
  /** The dock replaces the Windows taskbar while Isle runs (restored when Isle quits). */
  replaceTaskbar: boolean;
  /** Tray icons shown (chevron open) or tucked away. */
  trayOpen: boolean;
  /** Liquid glass, or the solid dark panel. */
  surface: 'glass' | 'dark';
  /** Pinned apps, in order. `null` until first run, when they're seeded from the Windows taskbar. */
  pins: DockPin[] | null;
}

const DEFAULTS: DockSettings = { autoHide: false, magnify: true, replaceTaskbar: false, trayOpen: true, surface: 'dark', pins: null };

const store = createStore<DockSettings>('isle.dock.v1', (raw) => {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    autoHide: pick(s.autoHide, isBool, DEFAULTS.autoHide),
    magnify: pick(s.magnify, isBool, DEFAULTS.magnify),
    replaceTaskbar: pick(s.replaceTaskbar, isBool, DEFAULTS.replaceTaskbar),
    trayOpen: pick(s.trayOpen, isBool, DEFAULTS.trayOpen),
    surface: s.surface === 'glass' ? 'glass' : 'dark',
    pins: Array.isArray(s.pins) ? (s.pins as DockPin[]) : null,
  };
});

export const useDockSettings = store.use;
export function updateDockSettings(patch: Partial<DockSettings>) {
  store.set((s) => ({ ...s, ...patch }));
}
