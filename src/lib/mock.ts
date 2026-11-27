/**
 * Browser-only stand-in for the Rust backend, so the UI runs with `pnpm dev` in any browser.
 * Never used inside the Tauri app.
 */
import type { AgentSession, AgentUsage, ArtPayload, DockApp, DockPin, LauncherApp, MediaInfo, MediaSnapshot, SystemStatus, TrayItem, WinToast } from './native';

type Handler = (payload: never) => void;
const handlers = new Map<string, Set<Handler>>();

function emit(event: string, payload: unknown) {
  handlers.get(event)?.forEach((h) => (h as (p: unknown) => void)(payload));
}

const TRACKS = [
  { title: 'Midnight Drive', artist: 'Neon Harbor', album: 'Coastlines', hues: [262, 318], duration: 214_000 },
  { title: 'Paper Lanterns', artist: 'Juno Vale', album: 'Low Tide', hues: [24, 352], duration: 187_000 },
  { title: 'Static Bloom', artist: 'Ostra', album: 'Fieldwork', hues: [168, 205], duration: 242_000 },
];

function artFor(i: number): string {
  const [a, b] = TRACKS[i].hues;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl(${a} 80% 58%)"/><stop offset="1" stop-color="hsl(${b} 75% 32%)"/></linearGradient></defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <circle cx="140" cy="62" r="34" fill="hsl(${a} 90% 80%)" opacity=".55"/>
    <path d="M0 150 Q60 110 110 140 T200 128 V200 H0Z" fill="hsl(${b} 70% 18%)" opacity=".7"/></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

let trackIndex = 0;
let media: MediaInfo = makeMedia(0, 41_000, true);
let art: ArtPayload = { key: 'mock-0', dataUrl: artFor(0) };
let system: SystemStatus = {
  battery: { percent: 82, charging: false, pluggedIn: false },
  volume: 64,
  muted: false,
  network: { kind: 'wifi', name: 'Home Wi-Fi', bars: 4, internet: true },
};

function makeMedia(i: number, positionMs: number, isPlaying: boolean): MediaInfo {
  const t = TRACKS[i];
  return {
    title: t.title,
    artist: t.artist,
    album: t.album,
    sourceApp: 'Spotify.exe',
    isPlaying,
    canPrev: true,
    canNext: true,
    canSeek: true,
    positionMs,
    durationMs: t.duration,
    updatedAtMs: Date.now(),
    artKey: `mock-${i}`,
  };
}

function currentPos(): number {
  return media.isPlaying ? media.positionMs + (Date.now() - media.updatedAtMs) : media.positionMs;
}

function changeTrack(delta: number) {
  trackIndex = (trackIndex + delta + TRACKS.length) % TRACKS.length;
  media = makeMedia(trackIndex, 0, true);
  art = { key: media.artKey, dataUrl: artFor(trackIndex) };
  emit('media://art', art);
  emit('media://update', media);
}

/** Browser stand-in for the backend's edge watcher: top (island) or bottom (dock) 3px, centred. */
const isDock = window.location.pathname.includes('dock');
let edgeWatcher = false;
function watchEdge() {
  if (edgeWatcher) return;
  edgeWatcher = true;
  let atEdge = false;
  const check = (x: number, y: number) => {
    const nearEdge = isDock ? y >= window.innerHeight - 3 : y <= 3;
    const now = y >= 0 && nearEdge && Math.abs(x - window.innerWidth / 2) <= (isDock ? 320 : 150);
    if (now !== atEdge) emit(isDock ? 'dock://edge' : 'island://edge', (atEdge = now));
  };
  window.addEventListener('mousemove', (e) => check(e.clientX, e.clientY));
  document.documentElement.addEventListener('mouseleave', () => check(-1, -1));
}

/* ---------- Dock ---------- */

/** Simple glossy app tile: gradient squircle with a glyph. */
function tile(h1: number, h2: number, glyph: string, light = 62): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="hsl(${h1} 78% ${light}%)"/><stop offset="1" stop-color="hsl(${h2} 72% ${light - 22}%)"/></linearGradient></defs>
    <rect x="8" y="8" width="112" height="112" rx="28" fill="url(#g)"/>
    <rect x="8" y="8" width="112" height="56" rx="28" fill="#fff" opacity=".08"/>
    <g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const ICONS = {
  files: tile(210, 222, '<path d="M34 46h22l8 8h30v34H34z"/>'),
  browser: tile(192, 214, '<circle cx="64" cy="64" r="28"/><path d="M36 64h56M64 36c-12 14-12 42 0 56M64 36c12 14 12 42 0 56"/>'),
  mail: tile(200, 230, '<rect x="34" y="42" width="60" height="44" rx="6"/><path d="M36 46l28 22 28-22"/>'),
  notes: tile(46, 34, '<path d="M42 48h44M42 64h44M42 80h28"/>', 66),
  music: tile(348, 330, '<path d="M54 82V42l34-6v40"/><circle cx="46" cy="82" r="8"/><circle cx="80" cy="76" r="8"/>'),
  terminal: tile(230, 240, '<path d="M40 48l16 16-16 16M64 82h24"/>', 30),
  code: tile(258, 280, '<path d="M50 46L34 64l16 18M78 46l16 18-16 18"/>'),
  trash: tile(220, 220, '<path d="M44 46h40M52 46v-6h24v6M48 46l4 42h24l4-42"/>', 70),
};

/** A distinct tile per launcher app name in the browser preview. */
function mockAppIcon(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const letter = name.slice(0, 1).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="hsl(${h} 70% 60%)"/><stop offset="1" stop-color="hsl(${(h + 30) % 360} 70% 40%)"/></linearGradient></defs>
    <rect x="8" y="8" width="112" height="112" rx="28" fill="url(#g)"/>
    <text x="64" y="82" font-family="Segoe UI, sans-serif" font-size="52" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const PINS: DockPin[] = [
  { id: 'files', name: 'Files', exe: 'c:/windows/explorer.exe', aumid: null, icon: ICONS.files, launch: 'files' },
  { id: 'browser', name: 'Browser', exe: 'c:/apps/browser.exe', aumid: null, icon: ICONS.browser, launch: 'browser' },
  { id: 'mail', name: 'Mail', exe: 'c:/apps/mail.exe', aumid: null, icon: ICONS.mail, launch: 'mail' },
  { id: 'notes', name: 'Notes', exe: 'c:/apps/notes.exe', aumid: null, icon: ICONS.notes, launch: 'notes' },
  { id: 'music', name: 'Music', exe: 'c:/apps/music.exe', aumid: null, icon: ICONS.music, launch: 'music' },
  { id: 'terminal', name: 'Terminal', exe: 'c:/apps/terminal.exe', aumid: null, icon: ICONS.terminal, launch: 'terminal' },
];

let nextHwnd = 100;
function app(id: keyof typeof ICONS, name: string, titles: string[], active = false): DockApp {
  return {
    id: `c:/apps/${id}.exe`,
    exe: id === 'files' ? 'c:/windows/explorer.exe' : `c:/apps/${id}.exe`,
    aumid: null,
    name,
    icon: ICONS[id],
    launch: id,
    windows: titles.map((title) => ({ hwnd: nextHwnd++, title, minimized: false })),
    active,
  };
}

let dockApps: DockApp[] = [
  app('browser', 'Browser', ['Isle — Design notes', 'Inbox — Mail'], true),
  app('music', 'Music', ['Midnight Drive']),
  app('code', 'Code', ['dock.tsx — isle']),
  app('terminal', 'Terminal', ['pwsh']),
];

/** Small round tray glyphs. */
function trayIcon(hue: number, glyph: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="14" fill="hsl(${hue} 70% 55%)"/>
    <g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const TRAY: TrayItem[] = [
  { id: 'chat', tooltip: 'Chat — 3 unread', icon: trayIcon(235, '<path d="M10 12h12M10 17h8"/>') },
  { id: 'games', tooltip: 'Games launcher', icon: trayIcon(210, '<circle cx="16" cy="16" r="5"/>') },
  { id: 'cloud', tooltip: 'Cloud sync — up to date', icon: trayIcon(200, '<path d="M11 20h10a4 4 0 0 0-1-8 5 5 0 0 0-9 2 3 3 0 0 0 0 6z"/>') },
  { id: 'isle', tooltip: 'Isle', icon: trayIcon(280, '<path d="M10 18c3-6 9-6 12 0"/>') },
];

let micMuted = false;
let darkMode = true;

function emitDock() {
  emit('dock://apps', dockApps);
}

export const mock = {
  on(event: string, handler: (payload: never) => void): () => void {
    if (event.endsWith('://edge')) watchEdge();
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(handler as Handler);
    return () => handlers.get(event)?.delete(handler as Handler);
  },
  mediaSnapshot: (): MediaSnapshot => ({ media, art }),
  dockApps: (): DockApp[] => dockApps,
  dockPins: (): DockPin[] => PINS,
  trayItems: (): TrayItem[] => TRAY,
  launcherApps: (): LauncherApp[] =>
    ['Calculator', 'Camera', 'Clock', 'Code', 'Files', 'Mail', 'Maps', 'Music', 'Notes', 'Paint', 'Photos', 'Settings', 'Store', 'Terminal', 'Browser', 'Weather', 'Chat', 'Games launcher']
      .sort()
      .map((name) => ({ name, target: `mock:${name}` })),
  windowsNotifications: (): WinToast[] => [
    { id: 3, app: 'Chat', aumid: 'mock.chat', title: 'Juno', body: 'Are we still on for tonight?', time: Date.now() - 4 * 60_000 },
    { id: 2, app: 'Chat', aumid: 'mock.chat', title: 'Ostra', body: 'Sent you the mixes', time: Date.now() - 18 * 60_000 },
    { id: 1, app: 'Mail', aumid: 'mock.mail', title: 'Your order has shipped', body: 'Arriving Thursday', time: Date.now() - 52 * 60_000 },
  ],
  agentSessions: (): AgentSession[] => [
    {
      id: 'a', agent: 'claude', project: 'isle-tauri', cwd: 'C:/code/isle-tauri', status: 'working',
      activity: 'Editing DynamicIsland.tsx', prompt: 'Add stacked notifications to the island',
      startedAt: Date.now() - 6 * 60_000, updatedAt: Date.now(), tools: 14, todosDone: 3, todosTotal: 5,
      currentTodo: 'Building the stacked notifications tab',
    },
    {
      id: 'b', agent: 'claude', project: 'website', cwd: 'C:/code/website', status: 'done',
      activity: 'Finished in 3 min · 9 steps', prompt: 'Fix the footer links', startedAt: Date.now() - 40 * 60_000,
      updatedAt: Date.now() - 35 * 60_000, tools: 9, todosDone: 2, todosTotal: 2, currentTodo: '',
    },
  ],
  agentUsage: (): AgentUsage => ({
    available: true, blockStart: Date.now() - 2.4 * 3_600_000, blockReset: Date.now() + 2.6 * 3_600_000,
    blockTokens: 1_480_000, blockMessages: 212, weekTokens: 9_800_000,
  }),
  micMuted: (): boolean => micMuted,
  toggleMic: (): boolean => (micMuted = !micMuted),
  darkMode: (): boolean => darkMode,
  dockIcon: (source: string): string | null =>
    source.startsWith('data:')
      ? source
      : source.startsWith('::')
        ? ICONS.trash
        : source.startsWith('mock:')
          ? mockAppIcon(source.slice(5))
          : null,
  systemSnapshot: (): SystemStatus => system,
  async call(cmd: string, args?: Record<string, unknown>) {
    switch (cmd) {
      case 'play_pause':
        media = { ...media, positionMs: currentPos(), updatedAtMs: Date.now(), isPlaying: !media.isPlaying };
        emit('media://update', media);
        break;
      case 'next_track':
        changeTrack(1);
        break;
      case 'prev_track':
        changeTrack(-1);
        break;
      case 'seek_to':
        media = { ...media, positionMs: Number(args?.positionMs ?? 0), updatedAtMs: Date.now() };
        emit('media://update', media);
        break;
      case 'set_volume':
        system = { ...system, volume: Math.round(Number(args?.level ?? 0)), muted: false };
        emit('system://status', system);
        break;
      case 'dock_focus': {
        const hwnds = (args?.hwnds as number[]) ?? [];
        const target = dockApps.find((a) => a.windows.some((w) => hwnds.includes(w.hwnd)));
        if (!target) break;
        const minimize = target.active && target.windows.length === 1;
        dockApps = dockApps.map((a) =>
          a === target
            ? { ...a, active: !minimize, windows: a.windows.map((w) => ({ ...w, minimized: minimize })) }
            : { ...a, active: false },
        );
        emitDock();
        break;
      }
      case 'dock_launch': {
        const pin = PINS.find((p) => p.launch === args?.target);
        if (!pin || dockApps.some((a) => a.exe === pin.exe)) break;
        window.setTimeout(() => {
          const id = pin.id as keyof typeof ICONS;
          dockApps = [...dockApps.map((a) => ({ ...a, active: false })), { ...app(id, pin.name, [pin.name], true), exe: pin.exe }];
          emitDock();
        }, 1400);
        break;
      }
      case 'dock_close': {
        const hwnds = (args?.hwnds as number[]) ?? [];
        dockApps = dockApps
          .map((a) => ({ ...a, windows: a.windows.filter((w) => !hwnds.includes(w.hwnd)) }))
          .filter((a) => a.windows.length > 0);
        emitDock();
        break;
      }
      case 'set_dark_mode':
        darkMode = Boolean(args?.dark);
        break;
      case 'quit_app':
        console.info('[mock] quit_app');
        break;
      case 'show_overlays':
        emit('overlay://reveal', args?.target);
        break;
      case 'restore_windows_taskbar':
        emit('dock://restore-taskbar', null);
        break;
      case 'toggle_mute':
        system = { ...system, muted: !system.muted };
        emit('system://status', system);
        break;
    }
  },
};
