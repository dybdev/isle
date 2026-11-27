import { AnimatePresence, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { MenuDotsSquareIcon, TrashBinMinimalisticIcon } from '@solar-icons/react/linear';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { native, type DockApp, type DockPin } from '../lib/native';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';
import { useAutoHide, useClock, useEdgeReveal, useFullscreen, useIslandHover, useReportBounds } from '../hooks/useIsland';
import { useSystem } from '../hooks/useSystem';
import { DockStatus, Tray, useTray, type PanelKind } from './DockStatus';
import { DockPopover, PanelContent } from './DockPanels';
import { LiquidGlass } from '../components/LiquidGlass';
import { DockItem, ICON, ICON_MAX, StartArt } from './DockItem';
import { DockMenu, type MenuEntry } from './DockMenu';
import { resetPinsFromTaskbar, useDockApps, useIcon, usePins } from './useDock';
import { matchesPin, pinFromApp } from './pinIdentity';

/** The Recycle Bin, as a shell parsing name (icon) and a `shell:` location (open). */
const RECYCLE_BIN = { icon: '::{645FF040-5081-101B-9F08-00AA002F954E}', launch: 'shell:RecycleBinFolder' };

const PAD = 7;
const GAP = 6;
const SEPARATOR_WIDTH = 9;
const PANEL_HEIGHT = ICON + PAD * 2;
const BOTTOM_GAP = 6;
/** Screen strip kept free for the dock when it replaces the taskbar and stays visible. */
const RESERVE = PANEL_HEIGHT + BOTTOM_GAP * 2;
/** Hide this long after the cursor leaves (auto-hide on). */
const HIDE_AFTER_MS = 1200;
const REVEAL_HOLD_MS = 3500;
const LAUNCH_TIMEOUT_MS = 6000;

interface AppEntry {
  key: string;
  name: string;
  icon: string;
  pin: DockPin | null;
  app: DockApp | null;
}

type MenuState =
  | { kind: 'actions'; x: number; entries: MenuEntry[]; trigger?: HTMLButtonElement }
  | { kind: 'overflow'; x: number; trigger: HTMLButtonElement };

function useDockWidth(statusRef: RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState(() => ({ viewport: window.innerWidth, status: 0 }));
  useLayoutEffect(() => {
    const read = () => {
      const viewport = window.innerWidth;
      const status = statusRef.current?.offsetWidth ?? 0;
      setWidth((old) => old.viewport === viewport && old.status === status ? old : { viewport, status });
    };
    const observer = new ResizeObserver(read);
    if (statusRef.current) observer.observe(statusRef.current);
    window.addEventListener('resize', read);
    read();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [statusRef]);
  return width;
}

function entryWidth(count: number, pinCount: number, more: boolean) {
  const tiles = count + Number(more);
  const divider = pinCount > 0 && count > pinCount ? SEPARATOR_WIDTH + GAP : 0;
  return tiles * ICON + Math.max(0, tiles - 1) * GAP + divider;
}

export function Dock() {
  const settings = useDockSettings();
  const apps = useDockApps();
  const pins = usePins(apps);
  const tray = useTray(settings.replaceTaskbar);
  const fullscreen = useFullscreen();
  const { status } = useSystem();
  const now = useClock();
  const { hovered, domHandlers } = useIslandHover(0, 160);
  const reduceMotion = useReducedMotion();
  const mouseX = useMotionValue(Infinity);
  const panelRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [panel, setPanel] = useState<{ kind: PanelKind; x: number } | null>(null);
  const [launching, setLaunching] = useState<Record<string, number>>({});
  const [showRequested, setShowRequested] = useState(false);
  const width = useDockWidth(statusRef);

  // Pinned apps first (with their running state), then running apps that aren't pinned.
  const entries = useMemo<AppEntry[]>(() => {
    const used = new Set<string>();
    const pinned = pins.map((pin) => {
      const app = apps.find((a) => !used.has(a.id) && matchesPin(pin, a)) ?? null;
      if (app) used.add(app.id);
      return { key: `pin:${pin.id}`, name: pin.name, icon: pin.icon, pin, app };
    });
    const others = apps
      .filter((a) => !used.has(a.id))
      .map((app) => ({ key: `app:${app.id}`, name: app.name, icon: app.icon, pin: null, app }));
    return [...pinned, ...others];
  }, [pins, apps]);

  const compactStatus = width.viewport < 640;
  const collapseControls = width.viewport < 360;
  const recycleInMenu = width.viewport < 420;
  const fixedWidth = 16 + PAD * 2 + 2 + ICON + SEPARATOR_WIDTH + GAP * 2
    + (recycleInMenu ? 0 : ICON + SEPARATOR_WIDTH + GAP * 2)
    + (settings.replaceTaskbar ? width.status + GAP : 0);
  const budget = width.viewport - fixedWidth;
  const fullWidth = entryWidth(entries.length, pins.length, recycleInMenu);
  const overflow = recycleInMenu || fullWidth > budget;
  let visibleCount = entries.length;
  while (visibleCount > 0 && entryWidth(visibleCount, pins.length, overflow) > budget) visibleCount--;
  const visibleEntries = entries.slice(0, visibleCount);
  const overflowEntries = entries.slice(visibleCount);
  // Leave room for every tile in the magnification range without reflowing the available slots.
  const magnify = settings.magnify && !reduceMotion && !overflow && budget - fullWidth >= 110;
  const overflowOpen = menu?.kind === 'overflow' && overflow && !fullscreen;
  const menuTakesFocus = !!menu?.trigger && (overflowOpen || menu.kind === 'actions') && !fullscreen;

  // A launch ends when the app shows a window, or after a timeout.
  useEffect(() => {
    const keys = Object.keys(launching);
    if (!keys.length) return;
    const done = keys.filter((k) => {
      const e = entries.find((x) => x.key === k);
      return !!e?.app?.windows.length || Date.now() - launching[k] > LAUNCH_TIMEOUT_MS;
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

  useEffect(() => native.onRestoreTaskbar(() => updateDockSettings({ replaceTaskbar: false })), []);
  useEffect(() => {
    let timer: number | undefined;
    const off = native.onReveal((target) => {
      if (target !== 'all' && target !== 'dock') return;
      setShowRequested(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShowRequested(false), REVEAL_HOLD_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!menuTakesFocus) return;
    void native.setKeyboardFocus(true);
    const closeOnBlur = () => setMenu(null);
    window.addEventListener('blur', closeOnBlur);
    return () => {
      window.removeEventListener('blur', closeOnBlur);
      void native.setKeyboardFocus(false);
    };
  }, [menuTakesFocus]);

  useEffect(() => {
    if (!fullscreen && (overflow || menu?.kind !== 'overflow')) return;
    setMenu(null);
    setPanel(null);
  }, [fullscreen, overflow, menu?.kind]);

  // Cursor left the dock: shrink icons back, close the menu shortly after.
  useEffect(() => {
    if (hovered || menuTakesFocus) return;
    mouseX.set(Infinity);
    const t = window.setTimeout(() => {
      setMenu(null);
      setPanel(null);
    }, 350);
    return () => window.clearTimeout(t);
  }, [hovered, mouseX, menuTakesFocus]);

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
  const { visible: shown, poke } = useAutoHide(settings.autoHide ? HIDE_AFTER_MS : 0, hovered || !!menu || !!panel || busy || showRequested);
  useEdgeReveal(poke, 120);
  const visible = shown && !fullscreen;
  const showCue = settings.autoHide && !shown && !fullscreen;

  // The Dock and its small reveal affordance take input. The rest of the overlay is click-through.
  useReportBounds(() => {
    if (showCue) return cueRef.current?.getBoundingClientRect() ?? null;
    const p = panelRef.current?.getBoundingClientRect();
    if (!p) return null;
    const lift = hovered && magnify ? ICON_MAX - ICON + 6 : 0;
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
  }, visible || showCue);

  const openMenu = (x: number, list: MenuEntry[]) => {
    setPanel(null);
    setMenu({ kind: 'actions', x, entries: list });
  };

  const togglePanel = (kind: PanelKind, x: number) => {
    setMenu(null);
    setPanel((p) => (p?.kind === kind ? null : { kind, x }));
  };

  const openControls = (button: HTMLButtonElement) => {
    const bounds = button.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2;
    const items: MenuEntry[] = [
      { kind: 'item', label: 'Network', onSelect: () => togglePanel('network', x) },
      { kind: 'item', label: 'Volume', onSelect: () => togglePanel('volume', x) },
    ];
    if (status?.battery) items.push({ kind: 'item', label: 'Battery', onSelect: () => togglePanel('battery', x) });
    setPanel(null);
    setMenu({ kind: 'actions', x, entries: items, trigger: button });
  };

  const launch = (key: string, target: string) => {
    setLaunching((l) => ({ ...l, [key]: Date.now() }));
    void native.dockLaunch(target);
  };

  const clickApp = (e: AppEntry) => {
    setMenu(null);
    if (e.app?.windows.length) void native.dockFocus(e.app.windows.map((w) => w.hwnd));
    else if (e.pin) launch(e.key, e.pin.launch);
  };

  const togglePin = (e: AppEntry) => {
    if (e.pin) updateDockSettings({ pins: pins.filter((p) => p.id !== e.pin!.id) });
    else if (e.app) updateDockSettings({ pins: [...pins, pinFromApp(e.app)] });
  };

  const appMenu = (e: AppEntry): MenuEntry[] => {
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

  const openRecycle = () => launch('trash', RECYCLE_BIN.launch);
  const overflowItems: MenuEntry[] = overflowEntries.map((entry) => ({
    kind: 'item',
    label: entry.name,
    hint: entry.app?.active ? 'Active' : entry.app?.windows.length ? 'Running' : undefined,
    onSelect: () => clickApp(entry),
    onContextMenu: menu?.kind === 'overflow'
      ? () => setMenu({ kind: 'actions', x: menu.x, entries: appMenu(entry), trigger: menu.trigger })
      : undefined,
  }));
  if (recycleInMenu) {
    if (overflowItems.length) overflowItems.push({ kind: 'sep' });
    overflowItems.push({ kind: 'item', label: 'Recycle Bin', onSelect: openRecycle });
  }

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
      {showCue && (
        <button
          ref={cueRef}
          type="button"
          aria-label="Show Dock"
          title="Show Dock"
          onClick={poke}
          className="pointer-events-auto absolute bottom-0 left-1/2 grid h-2 w-16 -translate-x-1/2 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-sky-200"
        >
          <span aria-hidden className="h-[3px] w-9 rounded-full bg-white/65 shadow-[0_1px_2px_#000]" />
        </button>
      )}
      <motion.div
        className="absolute inset-x-0 flex justify-center"
        style={{ bottom: BOTTOM_GAP }}
        initial={false}
        animate={{ y: visible ? 0 : PANEL_HEIGHT + BOTTOM_GAP + 24, opacity: visible ? 1 : 0 }}
        transition={reduceMotion ? { duration: 0 } : visible ? { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } : { type: 'spring', stiffness: 320, damping: 34 }}
      >
        <div
          ref={panelRef}
          role="toolbar"
          aria-label="Dock"
          inert={!visible}
          className={`relative isolate flex items-end rounded-[22px] ${
            settings.surface === 'glass'
              ? 'shadow-[0_12px_40px_rgba(0,0,0,0.35)]'
              : 'border border-white/[0.14] bg-[#202126] shadow-[0_12px_32px_rgba(0,0,0,0.35)]'
          } ${visible ? 'pointer-events-auto' : ''}`}
          style={{ height: PANEL_HEIGHT, padding: PAD, gap: GAP }}
          onMouseMove={(e) => mouseX.set(e.clientX)}
          onMouseLeave={() => mouseX.set(Infinity)}
          onContextMenu={backgroundMenu}
          {...domHandlers}
        >
          {settings.surface === 'glass' && <LiquidGlass active={visible} tint={0.22} className="-z-10" />}
          <DockItem
            mouseX={mouseX}
            magnify={magnify}
            label="Start"
            art={<StartArt />}
            onClick={() => {
              setMenu(null);
              void native.dockStartMenu();
            }}
            onContextMenu={(x) => openMenu(x, dockMenu)}
          />
          {(visibleEntries.length > 0 || overflow) && <Separator />}

          {visibleEntries.map((e, index) => (
            <Fragment key={e.key}>
              {index === pins.length && index > 0 && <Separator />}
              <DockItem
                mouseX={mouseX}
                magnify={magnify}
                label={e.name}
                iconSource={e.icon}
                running={!!e.app?.windows.length}
                active={!!e.app?.active}
                bouncing={!reduceMotion && e.key in launching}
                onClick={() => clickApp(e)}
                onContextMenu={(x) => openMenu(x, appMenu(e))}
              />
            </Fragment>
          ))}
          {overflow && (
            <button
              type="button"
              aria-label="More Dock items"
              aria-description={overflowEntries.some((e) => e.app?.active) ? 'The active app is in this menu' : undefined}
              aria-haspopup="menu"
              aria-expanded={overflowOpen}
              title="More Dock items"
              className="relative grid shrink-0 place-items-center rounded-xl bg-white/[0.08] text-white/85 hover:bg-white/[0.15] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-200 aria-expanded:bg-white/[0.15]"
              style={{ width: ICON, height: ICON }}
              onClick={({ currentTarget }) => {
                const bounds = currentTarget.getBoundingClientRect();
                setPanel(null);
                setMenu(overflowOpen ? null : { kind: 'overflow', x: bounds.x + bounds.width / 2, trigger: currentTarget });
              }}
            >
              <MenuDotsSquareIcon size={23} aria-hidden />
              {overflowEntries.some((e) => e.app?.active) && (
                <span aria-hidden className="absolute -bottom-[6px] left-1/2 h-1 w-4 -translate-x-1/2 rounded-full bg-sky-200" />
              )}
            </button>
          )}
          {!recycleInMenu && (
            <>
              <Separator />
              <RecycleBin mouseX={mouseX} magnify={magnify} onOpen={openRecycle} onMenu={(x) => openMenu(x, dockMenu)} />
            </>
          )}
          <div ref={statusRef} className="shrink-0 self-center" hidden={!settings.replaceTaskbar}>
            {settings.replaceTaskbar && (
              <DockStatus
                status={status}
                now={now}
                height={ICON}
                compact={compactStatus}
                collapseControls={collapseControls}
                tray={tray}
                panel={panel?.kind ?? null}
                onPanel={togglePanel}
                onControls={openControls}
              />
            )}
          </div>
        </div>
      </motion.div>

      <AnimatePresence>
        {menu && visible && (menu.kind === 'actions' || overflowOpen) && (
          <DockMenu
            ref={menuRef}
            key={menu.kind}
            x={menu.x}
            bottom={panelTop + 14}
            entries={menu.kind === 'overflow' ? overflowItems : menu.entries}
            label={menu.kind === 'overflow' ? 'More Dock items' : undefined}
            focusOnOpen={!!menu.trigger}
            onClose={(restoreFocus) => {
              if (restoreFocus) menu.trigger?.focus();
              setMenu(null);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {panel && visible && (
          <DockPopover ref={popRef} key={panel.kind} x={panel.x} bottom={panelTop + 14} width={panel.kind === 'calendar' ? 300 : 290}>
            {panel.kind === 'tray' ? (
              <>
                <div className="mb-2 px-1 text-[13px] font-semibold text-white/90">Tray icons</div>
                <Tray items={tray} wrap />
              </>
            ) : <PanelContent kind={panel.kind} status={status} now={now} />}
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
