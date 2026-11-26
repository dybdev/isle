import { AnimatePresence, motion, useMotionValue } from 'motion/react';
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear';
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { native, type DockApp, type DockPin } from '../lib/native';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';
import { useAutoHide, useClock, useEdgeReveal, useFullscreen, useIslandHover, useReportBounds } from '../hooks/useIsland';
import { useSystem } from '../hooks/useSystem';
import { DockStatus, type PanelKind } from './DockStatus';
import { DockPopover, PanelContent } from './DockPanels';
import { LiquidGlass } from '../components/LiquidGlass';
import { DockItem, ICON, ICON_MAX, StartArt } from './DockItem';
import { DockMenu, type MenuEntry } from './DockMenu';
import { matchesPin, pinFromApp, resetPinsFromTaskbar, useDockApps, useIcon, usePins } from './useDock';

/** The Recycle Bin, as a shell parsing name (icon) and a `shell:` location (open). */
const RECYCLE_BIN = { icon: '::{645FF040-5081-101B-9F08-00AA002F954E}', launch: 'shell:RecycleBinFolder' };

const PAD = 7;
const PANEL_HEIGHT = ICON + PAD * 2;
const BOTTOM_GAP = 6;
/** Screen strip kept free for the dock when it replaces the taskbar and stays visible. */
const RESERVE = PANEL_HEIGHT + BOTTOM_GAP * 2;
/** Hide this long after the cursor leaves (auto-hide on). */
const HIDE_AFTER_MS = 1200;
const LAUNCH_TIMEOUT_MS = 6000;

type Entry =
  | { kind: 'app'; key: string; name: string; icon: string; pin: DockPin | null; app: DockApp | null }
  | { kind: 'sep'; key: string };

interface MenuState {
  x: number;
  entries: MenuEntry[];
}

export function Dock() {
  const settings = useDockSettings();
  const pins = usePins();
  const apps = useDockApps();
  const fullscreen = useFullscreen();
  const { status } = useSystem();
  const now = useClock();
  const { hovered, domHandlers } = useIslandHover(0, 160);
  const mouseX = useMotionValue(Infinity);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [panel, setPanel] = useState<{ kind: PanelKind; x: number } | null>(null);
  const [launching, setLaunching] = useState<Record<string, number>>({});

  // Pinned apps first (with their running state), then running apps that aren't pinned.
  const entries = useMemo<Entry[]>(() => {
    const used = new Set<string>();
    const pinned: Entry[] = pins.map((pin) => {
      const app = apps.find((a) => !used.has(a.id) && matchesPin(pin, a)) ?? null;
      if (app) used.add(app.id);
      return { kind: 'app', key: `pin:${pin.id}`, name: pin.name, icon: pin.icon, pin, app };
    });
    const others: Entry[] = apps
      .filter((a) => !used.has(a.id))
      .map((app) => ({ kind: 'app', key: `app:${app.id}`, name: app.name, icon: app.icon, pin: null, app }));
    return others.length ? [...pinned, { kind: 'sep', key: 'sep-running' }, ...others] : pinned;
  }, [pins, apps]);

  // A launch ends when the app shows a window, or after a timeout.
  useEffect(() => {
    const keys = Object.keys(launching);
    if (!keys.length) return;
    const done = keys.filter((k) => {
      const e = entries.find((x) => x.key === k);
      return (e?.kind === 'app' && !!e.app?.windows.length) || Date.now() - launching[k] > LAUNCH_TIMEOUT_MS;
    });
    if (done.length) {
      setLaunching((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !done.includes(k))));
    }
    const t = window.setTimeout(() => setLaunching((l) => ({ ...l })), 1000);
    return () => window.clearTimeout(t);
  }, [entries, launching]);

  // Replace the Windows taskbar (the backend restores it on quit, or on the next launch after a crash).
  useEffect(() => {
    void native.setTaskbarHidden(settings.replaceTaskbar);
  }, [settings.replaceTaskbar]);

  // While replacing the taskbar, host other apps' tray icons too.
  useEffect(() => {
    void native.setTrayHost(settings.replaceTaskbar);
  }, [settings.replaceTaskbar]);

  // A dock that stays on screen keeps its strip free, so maximised windows stop above it.
  useEffect(() => {
    void native.setDockReserve(settings.replaceTaskbar && !settings.autoHide ? RESERVE : 0);
  }, [settings.replaceTaskbar, settings.autoHide]);

  // Cursor left the dock: shrink icons back, close the menu shortly after.
  useEffect(() => {
    if (hovered) return;
    mouseX.set(Infinity);
    const t = window.setTimeout(() => {
      setMenu(null);
      setPanel(null);
    }, 350);
    return () => window.clearTimeout(t);
  }, [hovered, mouseX]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(null);
      setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const busy = Object.keys(launching).length > 0;
  const { visible: shown, poke } = useAutoHide(settings.autoHide ? HIDE_AFTER_MS : 0, hovered || !!menu || !!panel || busy);
  useEdgeReveal(poke, 120);
  const visible = shown && !fullscreen;

  // Click-through everywhere except the dock (plus room for magnified icons) and an open menu.
  useReportBounds(() => {
    const p = panelRef.current?.getBoundingClientRect();
    if (!p) return null;
    const lift = hovered && settings.magnify ? ICON_MAX - ICON + 6 : 0;
    let left = p.left;
    let right = p.right;
    let top = p.top - lift;
    const bottom = p.bottom;
    for (const el of [menuRef.current, popRef.current]) {
      const m = el?.getBoundingClientRect();
      if (!m) continue;
      left = Math.min(left, m.left);
      right = Math.max(right, m.right);
      top = Math.min(top, m.top);
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  }, visible);

  const openMenu = (x: number, list: MenuEntry[]) => {
    setPanel(null);
    setMenu({ x, entries: list });
  };

  const togglePanel = (kind: PanelKind, x: number) => {
    setMenu(null);
    setPanel((p) => (p?.kind === kind ? null : { kind, x }));
  };

  const launch = (key: string, target: string) => {
    setLaunching((l) => ({ ...l, [key]: Date.now() }));
    void native.dockLaunch(target);
  };

  const clickApp = (e: Extract<Entry, { kind: 'app' }>) => {
    setMenu(null);
    if (e.app?.windows.length) void native.dockFocus(e.app.windows.map((w) => w.hwnd));
    else if (e.pin) launch(e.key, e.pin.launch);
  };

  const togglePin = (e: Extract<Entry, { kind: 'app' }>) => {
    if (e.pin) updateDockSettings({ pins: pins.filter((p) => p.id !== e.pin!.id) });
    else if (e.app) updateDockSettings({ pins: [...pins, pinFromApp(e.app)] });
  };

  const appMenu = (e: Extract<Entry, { kind: 'app' }>): MenuEntry[] => {
    const windows = e.app?.windows ?? [];
    const list: MenuEntry[] = [];
    if (windows.length) {
      list.push({ kind: 'header', label: e.name });
      for (const w of windows.slice(0, 6)) {
        list.push({
          kind: 'item',
          label: w.title || e.name,
          hint: w.minimized ? 'Minimised' : undefined,
          onSelect: () => void native.dockFocusWindow(w.hwnd),
        });
      }
      list.push({ kind: 'sep' });
      list.push({ kind: 'item', label: 'New window', onSelect: () => launch(e.key, e.app!.launch) });
    } else {
      list.push({ kind: 'item', label: 'Open', onSelect: () => e.pin && launch(e.key, e.pin.launch) });
    }
    list.push({ kind: 'item', label: e.pin ? 'Unpin from dock' : 'Keep in dock', onSelect: () => togglePin(e) });
    if (windows.length) {
      list.push({ kind: 'sep' });
      list.push({
        kind: 'item',
        label: windows.length > 1 ? `Close ${windows.length} windows` : 'Close window',
        danger: true,
        onSelect: () => void native.dockClose(windows.map((w) => w.hwnd)),
      });
    }
    return list;
  };

  const dockMenu: MenuEntry[] = [
    { kind: 'header', label: 'Dock' },
    { kind: 'item', label: 'Magnification', checked: settings.magnify, onSelect: () => updateDockSettings({ magnify: !settings.magnify }) },
    { kind: 'item', label: 'Auto-hide', checked: settings.autoHide, onSelect: () => updateDockSettings({ autoHide: !settings.autoHide }) },
    { kind: 'item', label: 'Replace Windows taskbar', checked: settings.replaceTaskbar, onSelect: () => updateDockSettings({ replaceTaskbar: !settings.replaceTaskbar }) },
    { kind: 'sep' },
    { kind: 'item', label: 'Isle settings…', onSelect: () => void native.openSettings('taskbar') },
    { kind: 'item', label: 'Reset pins from taskbar', onSelect: resetPinsFromTaskbar },
    { kind: 'item', label: 'Quit Isle', danger: true, onSelect: () => void native.quit() },
  ];

  const backgroundMenu = (e: MouseEvent) => {
    e.preventDefault();
    openMenu(e.clientX, dockMenu);
  };

  const panelTop = PANEL_HEIGHT + BOTTOM_GAP;

  return (
    <div className="pointer-events-none fixed inset-0">
      <motion.div
        className="absolute inset-x-0 flex justify-center"
        style={{ bottom: BOTTOM_GAP }}
        initial={false}
        animate={{ y: visible ? 0 : PANEL_HEIGHT + BOTTOM_GAP + 24, opacity: visible ? 1 : 0 }}
        transition={visible ? { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } : { type: 'spring', stiffness: 320, damping: 34 }}
      >
        <div
          ref={panelRef}
          role="toolbar"
          aria-label="Dock"
          className={`relative isolate flex items-end gap-1.5 rounded-[22px] ${
            settings.surface === 'glass'
              ? 'shadow-[0_12px_40px_rgba(0,0,0,0.35)]'
              : 'border border-white/[0.14] bg-[rgba(22,22,26,0.66)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_12px_40px_rgba(0,0,0,0.45)]'
          } ${visible ? 'pointer-events-auto' : ''}`}
          style={{ height: PANEL_HEIGHT, padding: PAD }}
          onMouseMove={(e) => mouseX.set(e.clientX)}
          onMouseLeave={() => mouseX.set(Infinity)}
          onContextMenu={backgroundMenu}
          {...domHandlers}
        >
          {settings.surface === 'glass' && <LiquidGlass active={visible} tint={0.22} className="-z-10" />}
          <DockItem
            mouseX={mouseX}
            magnify={settings.magnify}
            label="Start"
            art={<StartArt />}
            onClick={() => {
              setMenu(null);
              void native.dockStartMenu();
            }}
            onContextMenu={(x) => openMenu(x, dockMenu)}
          />
          <Separator />

          {entries.map((e) =>
            e.kind === 'sep' ? (
              <Separator key={e.key} />
            ) : (
              <Fragment key={e.key}>
                <DockItem
                  mouseX={mouseX}
                  magnify={settings.magnify}
                  label={e.name}
                  iconSource={e.app?.icon && !e.pin ? e.app.icon : e.icon}
                  running={!!e.app?.windows.length}
                  active={!!e.app?.active}
                  bouncing={e.key in launching}
                  onClick={() => clickApp(e)}
                  onContextMenu={(x) => openMenu(x, appMenu(e))}
                />
              </Fragment>
            ),
          )}

          <Separator />
          <RecycleBin mouseX={mouseX} magnify={settings.magnify} onOpen={() => launch('trash', RECYCLE_BIN.launch)} onMenu={(x) => openMenu(x, dockMenu)} />
          {settings.replaceTaskbar && (
            <>
              <Separator />
              <DockStatus status={status} now={now} height={ICON} panel={panel?.kind ?? null} onPanel={togglePanel} />
            </>
          )}
        </div>
      </motion.div>

      <AnimatePresence>
        {menu && visible && (
          <DockMenu ref={menuRef} key="menu" x={menu.x} bottom={panelTop + 14} entries={menu.entries} onClose={() => setMenu(null)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {panel && visible && (
          <DockPopover ref={popRef} key={panel.kind} x={panel.x} bottom={panelTop + 14} width={panel.kind === 'calendar' ? 300 : 290}>
            <PanelContent kind={panel.kind} status={status} now={now} />
          </DockPopover>
        )}
      </AnimatePresence>
    </div>
  );
}

function Separator() {
  return <div aria-hidden className="mx-1 w-px shrink-0 self-center bg-white/18" style={{ height: ICON * 0.72 }} />;
}

function RecycleBin({ mouseX, magnify, onOpen, onMenu }: { mouseX: ReturnType<typeof useMotionValue<number>>; magnify: boolean; onOpen: () => void; onMenu: (x: number) => void }) {
  const icon = useIcon(RECYCLE_BIN.icon);
  return (
    <DockItem
      mouseX={mouseX}
      magnify={magnify}
      label="Recycle Bin"
      art={
        icon ? (
          <img src={icon} alt="" draggable={false} className="size-full object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.35)]" />
        ) : (
          <span className="grid size-full place-items-center rounded-[24%] border border-white/12 bg-gradient-to-b from-white/18 to-white/6">
            <TrashBinMinimalisticIcon size={ICON * 0.5} className="text-white/85" />
          </span>
        )
      }
      onClick={onOpen}
      onContextMenu={onMenu}
    />
  );
}
