import { AnimatePresence, motion } from 'motion/react';
import {
  BellIcon, ChecklistMinimalisticIcon, CloseIcon, LightbulbMinimalisticIcon, MagnifierIcon,
  MinimizeIcon, MonitorIcon, PaletteIcon, SettingsIcon, StarsIcon, Tuning2Icon,
  WidgetIcon, WindowFrameIcon,
} from '@solar-icons/react/linear';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { isTauri, native } from '../lib/native';
import {
  ACCENTS, ALL_PANELS, HIDE_OPTIONS, updateSettings, useSettings, type PanelId, type Settings,
} from '../lib/settings';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';
import { clearNotices } from '../lib/notices';
import { formatDuration, formatTokens, useAgentUsage, useHookStatus } from '../lib/agents';
import { useWeather, describeWeather } from '../lib/weather';
import { useClock } from '../hooks/useIsland';
import { Segmented, Toggle } from '../components/ui';
import { RemindersList } from '../components/island/panels/RemindersPanel';
import { PANEL_META } from '../components/island/ExpandedView';
import { resetPinsFromTaskbar } from '../dock/useDock';
import { IslandPreview } from './IslandPreview';

type SectionId = 'general' | 'appearance' | 'island' | 'taskbar' | 'notifications' | 'controls' | 'agents' | 'reminders' | 'widgets' | 'about';

const SECTIONS: { id: SectionId; label: string; Icon: ComponentType<{ size?: number }>; keywords: string }[] = [
  { id: 'general', label: 'General', Icon: SettingsIcon, keywords: 'startup login auto-hide quit' },
  { id: 'appearance', label: 'Appearance', Icon: PaletteIcon, keywords: 'style notch island surface glass accent colour color progress wave corners theme' },
  { id: 'island', label: 'Island', Icon: WindowFrameIcon, keywords: 'tabs panels music widgets launcher' },
  { id: 'taskbar', label: 'Taskbar', Icon: MonitorIcon, keywords: 'dock taskbar tray magnification pins' },
  { id: 'notifications', label: 'Notifications', Icon: BellIcon, keywords: 'alerts banner reminders charger' },
  { id: 'controls', label: 'Controls', Icon: Tuning2Icon, keywords: 'dark mode light microphone lock desktop' },
  { id: 'agents', label: 'AI agents', Icon: StarsIcon, keywords: 'claude code agent hooks usage tokens limits' },
  { id: 'reminders', label: 'Reminders', Icon: ChecklistMinimalisticIcon, keywords: 'todo to-do tasks' },
  { id: 'widgets', label: 'Widgets', Icon: WidgetIcon, keywords: 'weather city world clock time zone' },
  { id: 'about', label: 'About', Icon: LightbulbMinimalisticIcon, keywords: 'version' },
];

export function SettingsApp() {
  const [section, setSection] = useState<SectionId>(() => {
    const q = new URLSearchParams(window.location.search).get('section') as SectionId | null;
    return q && SECTIONS.some((s) => s.id === q) ? q : 'general';
  });
  const [query, setQuery] = useState('');

  useEffect(
    () =>
      native.onSettingsSection((s) => {
        if (SECTIONS.some((x) => x.id === s)) setSection(s as SectionId);
      }),
    [],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? SECTIONS.filter((s) => s.label.toLowerCase().includes(q) || s.keywords.includes(q)) : SECTIONS;
  }, [query]);
  const current = SECTIONS.find((s) => s.id === section)!;

  return (
    <div className="flex h-full flex-col bg-[#121215] text-white">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-[232px] shrink-0 flex-col gap-0.5 border-r border-white/[0.06] bg-[#17171b] px-3 pb-3">
          <label className="mb-2 flex h-9 items-center gap-2 rounded-[11px] bg-white/[0.06] px-3 text-white/45 focus-within:bg-white/[0.1] focus-within:text-white">
            <MagnifierIcon size={15} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search settings"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/40"
            />
          </label>
          {shown.map((s) => {
            const active = s.id === section;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`relative flex h-9 items-center gap-3 rounded-[11px] px-3 text-left text-[13.5px] font-semibold transition-colors ${
                  active ? 'bg-white/[0.1] text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white/90'
                }`}
              >
                <s.Icon size={17} />
                {s.label}
                {active && <span className="absolute right-3 size-1.5 rounded-full bg-sky-300" />}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={section}
              className="mx-auto max-w-[720px] px-10 pt-6 pb-12"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
              transition={{ duration: 0.18 }}
            >
              <h1 className="mb-5 font-display text-[24px] font-bold">{current.label}</h1>
              <Section id={section} />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}

function TitleBar() {
  const win = isTauri ? getCurrentWindow() : null;
  return (
    <div data-tauri-drag-region className="flex h-11 shrink-0 items-center justify-between bg-[#17171b] pr-1.5 pl-4">
      <span data-tauri-drag-region className="text-[12.5px] font-bold tracking-wide text-white/70">
        Isle Settings
      </span>
      <div className="flex">
        <WinButton label="Minimise" onClick={() => void win?.minimize()}>
          <MinimizeIcon size={15} />
        </WinButton>
        <WinButton label="Close" danger onClick={() => void native.hideSettings()}>
          <CloseIcon size={15} />
        </WinButton>
      </div>
    </div>
  );
}

function WinButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid h-8 w-10 place-items-center rounded-[9px] text-white/60 transition-colors ${danger ? 'hover:bg-red-500/80 hover:text-white' : 'hover:bg-white/[0.08] hover:text-white'}`}
    >
      {children}
    </button>
  );
}

/* ---------- Building blocks ---------- */

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      {title && <h2 className="mb-2 px-1 text-[12px] font-bold uppercase tracking-[0.08em] text-white/40">{title}</h2>}
      <div className="divide-y divide-white/[0.06] rounded-[18px] bg-white/[0.04] px-5">{children}</div>
    </section>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <div className="text-[14px] font-semibold">{title}</div>
        {hint && <div className="mt-0.5 text-[12.5px] leading-snug text-white/50">{hint}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

function Button({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 rounded-[10px] px-3.5 text-[12.5px] font-semibold transition-colors ${
        danger ? 'bg-red-500/15 text-red-300 hover:bg-red-500/25' : 'bg-white/[0.08] text-white hover:bg-white/[0.14]'
      }`}
    >
      {children}
    </button>
  );
}

function TextInput({ value, onChange, placeholder, width = 220 }: { value: string; onChange: (v: string) => void; placeholder?: string; width?: number }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      spellCheck={false}
      style={{ width }}
      className="h-9 rounded-[10px] border border-white/[0.08] bg-black/30 px-3 text-[13px] text-white outline-none placeholder:text-white/35 focus:border-sky-300/50"
    />
  );
}

/* ---------- Sections ---------- */

function Section({ id }: { id: SectionId }) {
  switch (id) {
    case 'general':
      return <General />;
    case 'appearance':
      return <Appearance />;
    case 'island':
      return <IslandSection />;
    case 'taskbar':
      return <Taskbar />;
    case 'notifications':
      return <Notifications />;
    case 'controls':
      return <Controls />;
    case 'agents':
      return <Agents />;
    case 'reminders':
      return <Reminders />;
    case 'widgets':
      return <Widgets />;
    case 'about':
      return <About />;
  }
}

function General() {
  const s = useSettings();
  const [autostart, setAutostart] = useState(false);
  useEffect(() => {
    void native.autostart().then(setAutostart);
  }, []);
  return (
    <>
      <Group>
        <Row title="Start with Windows" hint="Open Isle when you sign in.">
          <Toggle
            checked={autostart}
            onChange={(v) => {
              setAutostart(v);
              void native.setAutostart(v);
            }}
          />
        </Row>
        <Row title="Auto-hide the island" hint="Slides away after a few seconds; touch the top edge of the screen to bring it back.">
          <Segmented<Settings['hideAfterMs']>
            value={s.hideAfterMs}
            options={HIDE_OPTIONS.map((ms) => ({ value: ms, label: ms === 0 ? 'Off' : `${ms / 1000}s` }))}
            onChange={(hideAfterMs) => updateSettings({ hideAfterMs })}
          />
        </Row>
      </Group>
      <Group title="Games">
        <Row
          title="Hide while gaming"
          hint="Keeps the island and dock out of the way, edges included, while a game is in front, even in windowed or borderless mode. Games from Steam, Epic, Riot, Xbox, GOG, Ubisoft and EA are recognised automatically."
        >
          <Toggle checked={s.gaming.hide} onChange={(hide) => updateSettings({ gaming: { ...s.gaming, hide } })} />
        </Row>
        <Row title="Also hide for" hint="Other games or apps, by program name, separated by commas (e.g. osu!.exe, minecraft).">
          <GameApps value={s.gaming.apps} onChange={(apps) => updateSettings({ gaming: { ...s.gaming, apps } })} />
        </Row>
      </Group>
      <Group>
        <Row title="Quit Isle" hint="Closes the island and dock. The Windows taskbar comes back.">
          <Button danger onClick={() => void native.quit()}>
            Quit
          </Button>
        </Row>
      </Group>
    </>
  );
}

function GameApps({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <input
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(text.split(',').map((t) => t.trim()).filter(Boolean))}
      placeholder="game.exe, other.exe"
      spellCheck={false}
      className="h-9 w-[240px] rounded-[10px] border border-white/[0.08] bg-black/30 px-3 text-[13px] text-white outline-none placeholder:text-white/35 focus:border-sky-300/50"
    />
  );
}

function Appearance() {
  const s = useSettings();
  return (
    <>
      <IslandPreview settings={s} />
      <Group>
        <Row title="Style" hint="A floating pill, or a notch fused to the top of the screen.">
          <Segmented value={s.style} options={[{ value: 'island', label: 'Island' }, { value: 'notch', label: 'Notch' }]} onChange={(style) => updateSettings({ style })} />
        </Row>
        <Row
          title="Surface"
          hint="Liquid glass shows what's behind the island, blurred and refracted. While it's on, the island stays out of screenshots, recordings and screen sharing. Tinted takes on the colour of what's playing."
        >
          <Segmented
            value={s.surface}
            options={[
              { value: 'black', label: 'Black' },
              { value: 'graphite', label: 'Graphite' },
              { value: 'tinted', label: 'Tinted' },
              { value: 'glass', label: 'Liquid glass' },
            ]}
            onChange={(surface) => updateSettings({ surface })}
          />
        </Row>
        <Row title="Accent" hint="Colours the progress, badges and highlights. Auto follows the album art.">
          <div className="flex gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a}
                type="button"
                aria-label={a === 'auto' ? 'Automatic accent' : `Accent ${a}`}
                onClick={() => updateSettings({ accent: a })}
                className={`size-7 rounded-full ring-offset-2 ring-offset-[#1a1a1e] transition-shadow ${s.accent === a ? 'ring-2 ring-white' : ''}`}
                style={{ background: a === 'auto' ? 'conic-gradient(#f472b6, #facc15, #4ade80, #7dd3fc, #a78bfa, #f472b6)' : a }}
              />
            ))}
          </div>
        </Row>
        <Row title="Progress bar" hint="Wave ripples like the song while it plays.">
          <Segmented value={s.progress} options={[{ value: 'wave', label: 'Wave' }, { value: 'line', label: 'Line' }]} onChange={(progress) => updateSettings({ progress })} />
        </Row>
        <Row title="Corners" hint="From squarer to fully round.">
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={40}
              max={100}
              value={Math.round(s.roundness * 100)}
              onChange={(e) => updateSettings({ roundness: Number(e.target.value) / 100 })}
              className="w-44 accent-white"
            />
            <span className="w-10 text-right text-[12.5px] font-semibold tabular-nums text-white/60">{Math.round(s.roundness * 100)}%</span>
          </div>
        </Row>
      </Group>
    </>
  );
}

const PANEL_HINTS: Record<PanelId, string> = {
  music: 'Artwork, controls, the song-shaped progress bar and volume.',
  widgets: 'Clock and world clock, to-do, weather and battery.',
  launcher: 'Search and open any installed app.',
  notifications: 'Windows notifications and agent alerts, stacked by app.',
  controls: 'Volume, microphone, dark mode, screenshot, lock and more.',
  agents: 'Coding agents: what they’re doing, progress, and usage.',
  reminders: 'Quick to-dos with optional reminder times.',
};

function IslandSection() {
  const s = useSettings();
  const toggle = (id: PanelId, on: boolean) => {
    const next = on ? ALL_PANELS.filter((p) => p === id || s.panels.includes(p)) : s.panels.filter((p) => p !== id);
    if (next.length) updateSettings({ panels: next });
  };
  return (
    <Group title="Tabs in the open island">
      {ALL_PANELS.map((id) => {
        const { label, Icon } = PANEL_META[id];
        return (
          <Row key={id} title={label} hint={PANEL_HINTS[id]}>
            <div className="flex items-center gap-3 text-white/50">
              <Icon size={18} />
              <Toggle checked={s.panels.includes(id)} onChange={(v) => toggle(id, v)} label={label} />
            </div>
          </Row>
        );
      })}
    </Group>
  );
}

function Taskbar() {
  const d = useDockSettings();
  return (
    <>
      <Group>
        <Row title="Replace the Windows taskbar" hint="The dock takes over; the Windows taskbar is hidden and comes back when Isle quits.">
          <Toggle checked={d.replaceTaskbar} onChange={(replaceTaskbar) => updateDockSettings({ replaceTaskbar })} />
        </Row>
        <Row title="Auto-hide the dock" hint="Off keeps it on screen and reserves its space, so maximised windows stop above it.">
          <Toggle checked={d.autoHide} onChange={(autoHide) => updateDockSettings({ autoHide })} />
        </Row>
        <Row title="Surface" hint="Liquid glass shows what's behind the dock (it then stays out of screenshots and recordings).">
          <Segmented value={d.surface} options={[{ value: 'glass', label: 'Liquid glass' }, { value: 'dark', label: 'Dark' }]} onChange={(surface) => updateDockSettings({ surface })} />
        </Row>
        <Row title="Magnification" hint="Icons grow under the cursor.">
          <Toggle checked={d.magnify} onChange={(magnify) => updateDockSettings({ magnify })} />
        </Row>
        <Row title="Show tray icons" hint="Background apps' icons next to the clock (the chevron in the dock).">
          <Toggle checked={d.trayOpen} onChange={(trayOpen) => updateDockSettings({ trayOpen })} />
        </Row>
      </Group>
      <Group>
        <Row title="Pinned apps" hint="Copy your pins from the Windows taskbar again. Right-click an app in the dock to pin or unpin it.">
          <Button onClick={resetPinsFromTaskbar}>Reset pins</Button>
        </Row>
      </Group>
    </>
  );
}

function Notifications() {
  const s = useSettings();
  const set = (patch: Partial<Settings['notify']>) => updateSettings({ notify: { ...s.notify, ...patch } });
  return (
    <>
      <Group title="Show a banner on the island for">
        <Row title="Windows notifications" hint="Messages, mail, downloads… every app's notifications pop up on the island and stack in its Notifications tab.">
          <Toggle checked={s.notify.windows} onChange={(windows) => set({ windows })} />
        </Row>
        <Row title="Agent finished" hint="When Claude Code completes a task.">
          <Toggle checked={s.notify.agentDone} onChange={(agentDone) => set({ agentDone })} />
        </Row>
        <Row title="Agent needs you" hint="When Claude Code is waiting for your permission or an answer.">
          <Toggle checked={s.notify.agentInput} onChange={(agentInput) => set({ agentInput })} />
        </Row>
        <Row title="Reminders" hint="When a reminder's time comes.">
          <Toggle checked={s.notify.reminders} onChange={(reminders) => set({ reminders })} />
        </Row>
        <Row title="Charger" hint="Plugged in and unplugged, with the battery level.">
          <Toggle checked={s.notify.power} onChange={(power) => set({ power })} />
        </Row>
        <Row title="New track" hint="Every time the song changes.">
          <Toggle checked={s.notify.media} onChange={(media) => set({ media })} />
        </Row>
      </Group>
      <Group>
        <Row title="Notification history" hint="Everything above is also listed in the island's Notifications tab.">
          <Button onClick={clearNotices}>Clear history</Button>
        </Row>
      </Group>
    </>
  );
}

function Controls() {
  const [dark, setDark] = useState<boolean | null>(null);
  const [mic, setMic] = useState<boolean | null>(null);
  useEffect(() => {
    void native.darkMode().then(setDark);
    void native.micMuted().then(setMic);
  }, []);
  return (
    <>
      <Group title="Windows">
        <Row title="Theme" hint="Light or dark for apps and Windows. Also in the island's Controls tab.">
          {dark !== null && (
            <Segmented
              value={dark ? 'dark' : 'light'}
              options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
              onChange={(v) => {
                setDark(v === 'dark');
                void native.setDarkMode(v === 'dark');
              }}
            />
          )}
        </Row>
        <Row title="Microphone" hint={mic === null ? 'No microphone found.' : 'Mute the default microphone for calls.'}>
          <Toggle checked={mic === true} onChange={() => void native.toggleMic().then(setMic)} label="Mute microphone" />
        </Row>
      </Group>
      <Group title="Shortcuts in the Controls tab">
        <Row title="Show desktop" hint="Minimise everything (Win+D).">
          <Button onClick={() => void native.systemAction('show_desktop')}>Try it</Button>
        </Row>
        <Row title="Screenshot" hint="Snip part of the screen (Win+Shift+S).">
          <Button onClick={() => void native.systemAction('screenshot')}>Try it</Button>
        </Row>
        <Row title="Lock" hint="Lock the PC (Win+L).">
          <Button onClick={() => void native.systemAction('lock')}>Lock now</Button>
        </Row>
      </Group>
    </>
  );
}

function Agents() {
  const s = useSettings();
  const [hooks, refresh] = useHookStatus();
  const usage = useAgentUsage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async (on: boolean) => {
    setBusy(true);
    setError(await native.setClaudeConnected(on));
    setBusy(false);
    refresh();
  };
  const budget = (patch: Partial<Settings['agentBudget']>) => updateSettings({ agentBudget: { ...s.agentBudget, ...patch } });

  return (
    <>
      <Group title="Claude Code">
        <Row
          title={hooks?.connected ? 'Connected' : 'Connect Claude Code'}
          hint={
            hooks?.connected
              ? 'The island shows what Claude Code is doing, its to-do progress, and pops up when it finishes or needs your input.'
              : `Adds small hooks to ${hooks?.settingsPath || '~/.claude/settings.json'} that tell Isle when Claude Code starts, uses a tool, needs you or finishes. Only this PC is involved; your other settings are kept and a backup is saved next to the file.`
          }
        >
          {hooks?.connected ? (
            <Button onClick={() => void connect(false)}>{busy ? 'Disconnecting…' : 'Disconnect'}</Button>
          ) : (
            <button
              type="button"
              disabled={busy || hooks?.listening === false}
              onClick={() => void connect(true)}
              className="h-8 rounded-[10px] bg-white px-3.5 text-[12.5px] font-bold text-black hover:bg-white/90 disabled:opacity-40"
            >
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          )}
        </Row>
        {(error || hooks?.listening === false) && (
          <div className="py-3 text-[12.5px] text-red-300">{error ?? 'Isle couldn’t open its local agent port (47812). Another app may be using it.'}</div>
        )}
        <Row title="Restart running sessions" hint="Claude Code reads hooks when a session starts, so sessions that were already open start reporting after you restart them." />
      </Group>

      <Group title="Usage">
        <Row
          title="Right now"
          hint={
            !usage
              ? 'Reading Claude Code’s local history…'
              : !usage.available
                ? 'No Claude Code history found on this PC.'
                : usage.blockReset
                  ? `${formatTokens(usage.blockTokens)} tokens in this 5-hour window (resets in ${formatDuration(usage.blockReset - Date.now())}) · ${formatTokens(usage.weekTokens)} this week.`
                  : `No active 5-hour window · ${formatTokens(usage.weekTokens)} tokens this week.`
          }
        />
        <Row title="5-hour budget" hint="Optional. Your plan's exact limit isn't published; set the token count you usually hit to see a percentage. 0 shows time left in the window instead.">
          <NumberInput value={s.agentBudget.block} onChange={(block) => budget({ block })} />
        </Row>
        <Row title="Weekly budget" hint="Optional, in tokens.">
          <NumberInput value={s.agentBudget.week} onChange={(week) => budget({ week })} />
        </Row>
      </Group>
    </>
  );
}

function NumberInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={0}
      step={100000}
      value={value || ''}
      placeholder="0"
      onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value) || 0)))}
      className="h-9 w-[160px] rounded-[10px] border border-white/[0.08] bg-black/30 px-3 text-right text-[13px] tabular-nums text-white outline-none placeholder:text-white/35 focus:border-sky-300/50"
    />
  );
}

function Reminders() {
  const now = useClock();
  return (
    <div className="h-[440px] rounded-[18px] bg-white/[0.04] p-4" style={{ '--accent': '#7dd3fc' } as React.CSSProperties}>
      <RemindersList now={now} inIsland={false} />
    </div>
  );
}

const ZONES = [
  'Pacific/Honolulu', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'America/Sao_Paulo',
  'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Moscow', 'Africa/Cairo', 'Asia/Dubai', 'Asia/Kolkata',
  'Asia/Bangkok', 'Asia/Singapore', 'Asia/Manila', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Sydney', 'Pacific/Auckland',
];

function Widgets() {
  const s = useSettings();
  const [city, setCity] = useState(s.weatherCity);
  const { weather, loading } = useWeather(s.weatherCity);
  useEffect(() => {
    const t = window.setTimeout(() => city !== s.weatherCity && updateSettings({ weatherCity: city.trim() }), 600);
    return () => window.clearTimeout(t);
  }, [city, s.weatherCity]);

  return (
    <>
      <Group title="Weather">
        <Row
          title="City"
          hint={
            !s.weatherCity
              ? 'Only the city name is sent to Open-Meteo to look up the forecast.'
              : loading
                ? 'Looking it up…'
                : weather
                  ? `${weather.city}: ${weather.temp}°, ${describeWeather(weather.code).label.toLowerCase()}.`
                  : `Couldn't find “${s.weatherCity}”.`
          }
        >
          <TextInput value={city} onChange={setCity} placeholder="e.g. Manila" />
        </Row>
      </Group>
      <Group title="World clock">
        <Row title="Label">
          <TextInput value={s.worldClock.label} onChange={(label) => updateSettings({ worldClock: { ...s.worldClock, label } })} placeholder="Tokyo" />
        </Row>
        <Row title="Time zone">
          <select
            value={s.worldClock.timeZone}
            onChange={(e) => updateSettings({ worldClock: { ...s.worldClock, timeZone: e.target.value } })}
            className="h-9 w-[220px] rounded-[10px] border border-white/[0.08] bg-[#1d1d22] px-2.5 text-[13px] text-white outline-none"
          >
            {ZONES.map((z) => (
              <option key={z} value={z}>
                {z.replace('_', ' ')}
              </option>
            ))}
          </select>
        </Row>
      </Group>
    </>
  );
}

function About() {
  return (
    <Group>
      <Row title="Isle" hint="A Dynamic Island, dock and taskbar for Windows. Version 0.1.2." />
      <Row title="Made with" hint="Tauri, Rust, React, Motion, Tailwind, Solar icons and Plus Jakarta Sans." />
    </Group>
  );
}
