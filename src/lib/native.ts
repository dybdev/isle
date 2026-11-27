/**
 * Typed bridge to the Rust backend. Every event name and command here matches
 * `src-tauri/src/lib.rs` (events) and the `#[tauri::command]` functions.
 *
 * Outside Tauri (plain `pnpm dev` in a browser) the same API is served by a mock feed so the
 * UI can be built and previewed without the native side.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { mock } from './mock';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Which window this page is: the `island` (top), the `dock` (bottom) or `settings`. */
export const windowLabel: 'island' | 'dock' | 'settings' = isTauri
  ? (getCurrentWindow().label as 'island' | 'dock' | 'settings')
  : window.location.pathname.includes('dock')
    ? 'dock'
    : window.location.pathname.includes('settings')
      ? 'settings'
      : 'island';

/** An installed app from the Start menu's "All apps" list. */
export interface LauncherApp {
  name: string;
  /** `shell:AppsFolder\…` path, for `dockIcon` and `dockLaunch`. */
  target: string;
}

export interface MediaInfo {
  title: string;
  artist: string;
  album: string;
  sourceApp: string;
  isPlaying: boolean;
  canPrev: boolean;
  canNext: boolean;
  canSeek: boolean;
  positionMs: number;
  durationMs: number;
  /** Unix ms when `positionMs` was sampled. */
  updatedAtMs: number;
  artKey: string;
}

export interface ArtPayload {
  key: string;
  dataUrl: string | null;
}

export interface BatteryInfo {
  percent: number;
  charging: boolean;
  pluggedIn: boolean;
}

export interface NetworkInfo {
  kind: 'wifi' | 'ethernet' | 'cellular' | 'none';
  /** Wi-Fi SSID or connection name. */
  name: string | null;
  /** Signal strength 0–5 for wireless connections. */
  bars: number | null;
  internet: boolean;
}

export interface SystemStatus {
  battery: BatteryInfo | null;
  volume: number;
  muted: boolean;
  network: NetworkInfo;
}

export interface MediaSnapshot {
  media: MediaInfo | null;
  art: ArtPayload | null;
}

export interface IslandRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DockWindow {
  hwnd: number;
  title: string;
  minimized: boolean;
}

/** A running app: its windows grouped by executable. */
export interface DockApp {
  id: string;
  /** Lower-case exe path. */
  exe: string;
  aumid: string | null;
  name: string;
  /** Source for `dockIcon`. */
  icon: string;
  /** Target for `dockLaunch` (opens another instance / window). */
  launch: string;
  /** Front-to-back z-order. */
  windows: DockWindow[];
  active: boolean;
}

/** A pinned dock entry (seeded from the user's own Windows taskbar pins). */
export interface DockPin {
  id: string;
  name: string;
  /** Lower-case target exe; empty for Store apps. */
  exe: string;
  aumid: string | null;
  icon: string;
  launch: string;
}

/** Another app's notification-area icon, hosted for the dock. */
export interface TrayItem {
  id: string;
  tooltip: string;
  /** PNG data URL. */
  icon: string | null;
}

/** A Windows toast notification mirrored from the system's notification list. */
export interface WinToast {
  id: number;
  app: string;
  /** `shell:AppsFolder\\<aumid>` gives the app's icon. */
  aumid: string;
  title: string;
  body: string;
  time: number;
}

/** A coding agent session (Claude Code), live from its hooks. */
export interface AgentSession {
  id: string;
  agent: string;
  project: string;
  cwd: string;
  status: 'working' | 'waiting' | 'done' | 'idle';
  activity: string;
  prompt: string;
  startedAt: number;
  updatedAt: number;
  tools: number;
  todosDone: number;
  todosTotal: number;
  currentTodo: string;
}

export interface AgentAlert {
  kind: 'done' | 'attention';
  agent: string;
  project: string;
  message: string;
}

/** Token use from Claude Code's local transcripts. */
export interface AgentUsage {
  available: boolean;
  blockStart: number | null;
  blockReset: number | null;
  blockTokens: number;
  blockMessages: number;
  weekTokens: number;
}

export interface HookStatus {
  connected: boolean;
  listening: boolean;
  settingsPath: string;
}

export type OverlayTarget = 'island' | 'dock' | 'all';

/** Event names. Hover and edge are per overlay window, the rest are app-wide. */
export const EVENTS = {
  hover: `${windowLabel}://hover`,
  edge: `${windowLabel}://edge`,
  openSettings: 'island://open-settings',
  media: 'media://update',
  art: 'media://art',
  system: 'system://status',
  dockApps: 'dock://apps',
  restoreTaskbar: 'dock://restore-taskbar',
  fullscreen: 'overlay://fullscreen',
  reveal: 'overlay://reveal',
  tray: 'tray://icons',
  settingsSection: 'settings://section',
  backdrop: `${windowLabel}://backdrop`,
  winToast: 'notify://toast',
  agentSessions: 'agent://sessions',
  agentAlert: 'agent://alert',
};

export interface EventMap {
  hover: boolean;
  edge: boolean;
  openSettings: null;
  media: MediaInfo | null;
  art: ArtPayload;
  system: SystemStatus;
  dockApps: DockApp[];
  restoreTaskbar: null;
  fullscreen: boolean;
  reveal: OverlayTarget;
  tray: TrayItem[];
  settingsSection: string;
  backdrop: Backdrop;
  winToast: WinToast;
  agentSessions: AgentSession[];
  agentAlert: AgentAlert;
}

/** Live picture of the screen behind this overlay, for liquid glass (CSS px within the window). */
export interface Backdrop {
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

type Unsubscribe = () => void;

function on<E extends keyof EventMap>(key: E, handler: (payload: EventMap[E]) => void): Unsubscribe {
  const event = EVENTS[key];
  if (!isTauri) return mock.on(event, handler);
  let disposed = false;
  let unlisten: (() => void) | undefined;
  listen<EventMap[E]>(event, (e) => handler(e.payload)).then((u) => {
    if (disposed) u();
    else unlisten = u;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

async function call(cmd: string, args?: Record<string, unknown>): Promise<void> {
  if (!isTauri) return mock.call(cmd, args);
  try {
    await invoke(cmd, args);
  } catch (err) {
    console.warn(`[isle] ${cmd} failed:`, err);
  }
}

export const native = {
  onHover: (h: (over: boolean) => void) => on('hover', h),
  /** Cursor touched / left the screen edge this overlay is pinned to (reveals it when hidden). */
  onEdge: (h: (atEdge: boolean) => void) => on('edge', h),
  onOpenSettings: (h: () => void) => on('openSettings', () => h()),
  onMedia: (h: (m: MediaInfo | null) => void) => on('media', h),
  onArt: (h: (a: ArtPayload) => void) => on('art', h),
  onSystem: (h: (s: SystemStatus) => void) => on('system', h),
  onDockApps: (h: (apps: DockApp[]) => void) => on('dockApps', h),
  /** A fullscreen game, video or presentation is in front. */
  onFullscreen: (h: (fullscreen: boolean) => void) => on('fullscreen', h),
  fullscreenSnapshot: (): Promise<boolean> =>
    isTauri ? invoke<boolean>('fullscreen_active').catch(() => false) : Promise.resolve(false),
  onReveal: (h: (target: OverlayTarget) => void) => on('reveal', h),
  showOverlays: (target: OverlayTarget) => call('show_overlays', { target }),
  revealShortcut: (): Promise<string | null> =>
    isTauri ? invoke<string | null>('show_shortcut').catch(() => null) : Promise.resolve('Ctrl+Alt+I'),
  onRestoreTaskbar: (h: () => void) => on('restoreTaskbar', h),
  restoreWindowsTaskbar: () => call('restore_windows_taskbar'),
  onTray: (h: (items: TrayItem[]) => void) => on('tray', h),
  onSettingsSection: (h: (section: string) => void) => on('settingsSection', h),
  onBackdrop: (h: (b: Backdrop) => void) => on('backdrop', h),
  onWinToast: (h: (t: WinToast) => void) => on('winToast', h),
  onAgentSessions: (h: (s: AgentSession[]) => void) => on('agentSessions', h),
  onAgentAlert: (h: (a: AgentAlert) => void) => on('agentAlert', h),
  /** The last day's Windows notifications (history; new ones arrive as `onWinToast`). */
  windowsNotifications: (): Promise<WinToast[]> =>
    isTauri ? invoke<WinToast[]>('windows_notifications').catch(() => []) : Promise.resolve(mock.windowsNotifications()),
  agentSessions: (): Promise<AgentSession[]> =>
    isTauri ? invoke<AgentSession[]>('agent_sessions').catch(() => []) : Promise.resolve(mock.agentSessions()),
  agentUsage: (): Promise<AgentUsage | null> =>
    isTauri ? invoke<AgentUsage>('agent_usage').catch(() => null) : Promise.resolve(mock.agentUsage()),
  claudeHookStatus: (): Promise<HookStatus | null> =>
    isTauri ? invoke<HookStatus>('claude_hook_status').catch(() => null) : Promise.resolve({ connected: false, listening: true, settingsPath: '~/.claude/settings.json' }),
  /** Adds (true) or removes (false) Isle's hooks in Claude Code's settings. Resolves to an error message or null. */
  setClaudeConnected: (connect: boolean): Promise<string | null> =>
    isTauri
      ? invoke(connect ? 'connect_claude_code' : 'disconnect_claude_code').then(() => null, (e) => String(e))
      : Promise.resolve(null),
  /** Liquid glass on/off for this window: streams the screen behind it and hides it from capture. */
  setGlass: (enabled: boolean): Promise<void> => (isTauri ? invoke('set_glass', { enabled }) : Promise.resolve()),

  mediaSnapshot: (): Promise<MediaSnapshot> =>
    isTauri ? invoke<MediaSnapshot>('media_snapshot') : Promise.resolve(mock.mediaSnapshot()),
  systemSnapshot: (): Promise<SystemStatus | null> =>
    isTauri ? invoke<SystemStatus | null>('system_snapshot') : Promise.resolve(mock.systemSnapshot()),

  playPause: () => call('play_pause'),
  nextTrack: () => call('next_track'),
  prevTrack: () => call('prev_track'),
  seekTo: (positionMs: number) => call('seek_to', { positionMs }),
  setVolume: (level: number) => call('set_volume', { level }),
  toggleMute: () => call('toggle_mute'),

  reportBounds: (rect: IslandRect): Promise<void> =>
    isTauri ? invoke('report_bounds', { rect }) : Promise.resolve(),
  /** Keeps hover and clicks on this overlay while a slider is dragged past its edge. */
  setGrab: (active: boolean): Promise<void> =>
    isTauri ? invoke('set_grab', { active }) : Promise.resolve(),
  quit: () => call('quit_app'),
  /** Opens the settings window, optionally on a section. */
  openSettings: (section?: string) => call('open_settings', { section: section ?? null }),
  hideSettings: () => call('hide_settings'),
  /** Let this overlay take keyboard focus while a text field is in use. */
  setKeyboardFocus: (enable: boolean) => call('set_keyboard_focus', { enable }),
  launcherApps: (): Promise<LauncherApp[]> =>
    isTauri ? invoke<LauncherApp[]>('launcher_apps').catch(() => []) : Promise.resolve(mock.launcherApps()),
  micMuted: (): Promise<boolean | null> => (isTauri ? invoke<boolean | null>('mic_muted').catch(() => null) : Promise.resolve(mock.micMuted())),
  toggleMic: (): Promise<boolean | null> => (isTauri ? invoke<boolean | null>('toggle_mic').catch(() => null) : Promise.resolve(mock.toggleMic())),
  darkMode: (): Promise<boolean> => (isTauri ? invoke<boolean>('dark_mode').catch(() => true) : Promise.resolve(mock.darkMode())),
  setDarkMode: (dark: boolean) => call('set_dark_mode', { dark }),
  /** "show_desktop" | "screenshot" | "lock" | "task_view" */
  systemAction: (action: string) => call('system_action', { action }),
  autostart: (): Promise<boolean> => (isTauri ? invoke<boolean>('autostart').catch(() => false) : Promise.resolve(false)),
  setAutostart: (enabled: boolean) => call('set_autostart', { enabled }),

  dockApps: (): Promise<DockApp[]> => (isTauri ? invoke<DockApp[]>('dock_apps') : Promise.resolve(mock.dockApps())),
  dockPins: (): Promise<DockPin[]> => (isTauri ? invoke<DockPin[]>('dock_pins') : Promise.resolve(mock.dockPins())),
  /** PNG data URL for an app, shortcut or shell item (cached by the backend). */
  dockIcon: (source: string): Promise<string | null> =>
    isTauri ? invoke<string | null>('dock_icon', { source }).catch(() => null) : Promise.resolve(mock.dockIcon(source)),
  dockFocus: (hwnds: number[]) => call('dock_focus', { hwnds }),
  dockFocusWindow: (hwnd: number) => call('dock_focus_window', { hwnd }),
  dockLaunch: (target: string) => call('dock_launch', { target }),
  dockClose: (hwnds: number[]) => call('dock_close', { hwnds }),
  dockStartMenu: () => call('dock_start_menu'),
  setTaskbarHidden: (hidden: boolean) => call('set_taskbar_hidden', { hidden }),
  /** Hide the island and dock while a game is in front (plus these extra exe names). */
  setGameRules: (enabled: boolean, apps: string[]) => call('set_game_rules', { enabled, apps }),
  /** Reserve a strip (logical px) at the bottom of the screen for the dock; 0 releases it. */
  setDockReserve: (height: number) => call('set_dock_reserve', { height }),
  /** Windows Quick Settings (Win+A). */
  quickSettings: () => call('dock_quick_settings'),
  /** Windows notification centre + calendar (Win+N). */
  notifications: () => call('dock_notifications'),
  trayItems: (): Promise<TrayItem[]> => (isTauri ? invoke<TrayItem[]>('tray_items') : Promise.resolve(mock.trayItems())),
  /** Forward a click to the app that owns a tray icon. */
  trayClick: (id: string, button: 'left' | 'right' | 'double') => call('tray_click', { id, button }),
  /** Host other apps' tray icons (while the dock replaces the taskbar). */
  setTrayHost: (enabled: boolean) => call('set_tray_host', { enabled }),
};
