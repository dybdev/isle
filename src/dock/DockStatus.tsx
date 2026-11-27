import { AnimatePresence, motion } from 'motion/react';
import {
  AltArrowLeftIcon, BatteryChargeIcon, BatteryFullIcon, BatteryHalfIcon, BatteryLowIcon, GlobalIcon,
  SignalHighIcon, SignalLowIcon, SignalMediumIcon, Tuning2Icon, VolumeCrossIcon, VolumeLoudIcon, VolumeSmallIcon,
  WiFiCrossIcon, WiFiHighIcon, WiFiLowIcon, WiFiNoneIcon,
} from '@solar-icons/react/linear';
import { useEffect, useState, type MouseEvent, type ReactNode, type WheelEvent } from 'react';
import { native, type BatteryInfo, type NetworkInfo, type SystemStatus, type TrayItem } from '../lib/native';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';

export type PanelKind = 'network' | 'volume' | 'battery' | 'calendar' | 'tray';

interface Props {
  status: SystemStatus | null;
  now: Date;
  height: number;
  compact: boolean;
  collapseControls: boolean;
  tray: TrayItem[];
  /** Which panel is open, to highlight its button. */
  panel: PanelKind | null;
  /** Toggle a panel anchored at the button's centre x. */
  onPanel: (kind: PanelKind, x: number) => void;
  onControls: (button: HTMLButtonElement) => void;
}

/**
 * Right end of the dock while it replaces the Windows taskbar: the tray (behind a chevron),
 * then network, volume, battery and the clock, each opening its own panel.
 */
export function DockStatus({ status, now, height, compact, collapseControls, tray, panel, onPanel, onControls }: Props) {
  const { trayOpen } = useDockSettings();
  const trayInPanel = compact || tray.length > 4;
  const trayExpanded = trayInPanel ? panel === 'tray' : trayOpen;
  const volume = status?.muted ? 0 : (status?.volume ?? 0);
  const VolumeIcon = volume === 0 ? VolumeCrossIcon : volume < 50 ? VolumeSmallIcon : VolumeLoudIcon;
  const battery = status?.battery ?? null;

  const open = (kind: PanelKind) => (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onPanel(kind, r.left + r.width / 2);
  };

  // Scroll over the volume button to change the volume, like the Windows taskbar.
  const wheel = (e: WheelEvent) => {
    if (!status) return;
    void native.setVolume(Math.max(0, Math.min(100, status.volume + (e.deltaY < 0 ? 2 : -2))));
  };

  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const date = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <div role="group" aria-label="Windows status" className="flex shrink-0 items-center gap-0.5 self-center rounded-[15px] bg-black/25 px-1" style={{ height }}>
      {tray.length > 0 && (
        <>
          <StatusButton
            label={trayExpanded ? 'Hide tray icons' : `Show tray icons (${tray.length})`}
            active={trayExpanded}
            onClick={trayInPanel ? open('tray') : () => updateDockSettings({ trayOpen: !trayOpen })}
            narrow
          >
            <motion.span className="grid" animate={{ rotate: trayExpanded ? (trayInPanel ? -90 : 180) : trayInPanel ? 90 : 0 }} transition={{ type: 'spring', stiffness: 400, damping: 26 }}>
              <AltArrowLeftIcon size={17} />
            </motion.span>
          </StatusButton>
          <AnimatePresence initial={false}>
            {trayOpen && !trayInPanel && (
              <motion.div
                key="tray"
                className="flex h-full items-center overflow-hidden"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 'auto', opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              >
                <Tray items={tray} />
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      {collapseControls ? (
        <StatusButton label="System controls" onClick={(e) => onControls(e.currentTarget)} onWheel={wheel} narrow>
          <Tuning2Icon size={19} />
        </StatusButton>
      ) : (
        <>
          <StatusButton label={networkLabel(status?.network)} active={panel === 'network'} onClick={open('network')} narrow={compact}>
            <NetworkIcon net={status?.network} />
          </StatusButton>
          <StatusButton label={status?.muted ? 'Muted' : `Volume ${volume}%`} active={panel === 'volume'} onClick={open('volume')} onWheel={wheel} narrow={compact}>
            <VolumeIcon size={19} />
          </StatusButton>
          {battery && (
            <StatusButton label={`Battery ${battery.percent}%`} active={panel === 'battery'} onClick={open('battery')} narrow={compact}>
              <BatteryGlyph battery={battery} />
              {!compact && <span className="text-[12px] font-semibold tabular-nums">{battery.percent}%</span>}
            </StatusButton>
          )}
        </>
      )}
      <StatusButton label={`Calendar, ${time}, ${now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`} active={panel === 'calendar'} onClick={open('calendar')} narrow={compact}>
        <span className="flex flex-col items-end leading-tight">
          <span className="text-[13px] font-semibold tabular-nums text-white/90">{time}</span>
          {!compact && <span className="text-[11px] font-medium text-white/65">{date}</span>}
        </span>
      </StatusButton>
    </div>
  );
}

function StatusButton({
  label, active, narrow, onClick, onWheel, children,
}: { label: string; active?: boolean; narrow?: boolean; onClick: (e: MouseEvent<HTMLButtonElement>) => void; onWheel?: (e: WheelEvent) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={active}
      onClick={onClick}
      onWheel={onWheel}
      onContextMenu={(e) => e.stopPropagation()}
      className={`flex h-full items-center gap-1.5 rounded-[14px] text-white/85 transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-200 ${
        narrow ? 'px-1.5' : 'px-2.5'
      } ${active ? 'bg-white/[0.12] text-white' : ''}`}
    >
      {children}
    </button>
  );
}

/** Live tray icons from the backend's tray host. */
export function useTray(enabled: boolean): TrayItem[] {
  const [items, setItems] = useState<TrayItem[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const off = native.onTray(setItems);
    // Apps re-register their icons in a burst right after the host starts, possibly before
    // this listener is attached, so also read the snapshot a few times early on.
    const read = () => void native.trayItems().then((t) => t.length && setItems(t));
    read();
    const timers = [1200, 3500, 8000].map((ms) => window.setTimeout(read, ms));
    return () => {
      off();
      timers.forEach(window.clearTimeout);
    };
  }, [enabled]);
  return enabled ? items : [];
}

/** Background apps' notification-area icons in one row. Clicks go to the owning app. */
export function Tray({ items, wrap = false }: { items: TrayItem[]; wrap?: boolean }) {
  const right = (e: MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    void native.trayClick(id, 'right');
  };
  return (
    <div className={`flex items-center gap-0.5 px-0.5 ${wrap ? 'flex-wrap' : ''}`}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          title={t.tooltip}
          aria-label={t.tooltip || 'Tray icon'}
          onClick={() => void native.trayClick(t.id, 'left')}
          onDoubleClick={() => void native.trayClick(t.id, 'double')}
          onContextMenu={(e) => right(e, t.id)}
          className="grid size-8 shrink-0 place-items-center rounded-[10px] transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-200"
        >
          {t.icon && <img src={t.icon} alt="" draggable={false} className="size-[18px] object-contain" />}
        </button>
      ))}
    </div>
  );
}

export function BatteryGlyph({ battery, size = 19 }: { battery: BatteryInfo; size?: number }) {
  const Icon = battery.charging || battery.pluggedIn
    ? BatteryChargeIcon
    : battery.percent > 70
      ? BatteryFullIcon
      : battery.percent > 30
        ? BatteryHalfIcon
        : BatteryLowIcon;
  return <Icon size={size} className={battery.pluggedIn ? 'text-emerald-300' : battery.percent <= 20 ? 'text-red-300' : ''} />;
}

export function NetworkIcon({ net, size = 19 }: { net: NetworkInfo | undefined; size?: number }) {
  const offline = !net || net.kind === 'none';
  const Icon = offline
    ? WiFiCrossIcon
    : net.kind === 'ethernet'
      ? GlobalIcon
      : net.kind === 'cellular'
        ? (net.bars ?? 0) >= 4
          ? SignalHighIcon
          : (net.bars ?? 0) >= 2
            ? SignalMediumIcon
            : SignalLowIcon
        : (net.bars ?? 5) >= 4
          ? WiFiHighIcon
          : (net.bars ?? 0) >= 2
            ? WiFiLowIcon
            : WiFiNoneIcon;
  return (
    <span className="relative grid">
      <Icon size={size} className={offline ? 'text-white/45' : ''} />
      {/* Connected but no internet: small amber dot. */}
      {!offline && !net.internet && <span className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-amber-400" />}
    </span>
  );
}

export function networkLabel(net: NetworkInfo | undefined): string {
  if (!net || net.kind === 'none') return 'Not connected';
  const name = net.name ?? (net.kind === 'ethernet' ? 'Ethernet' : net.kind === 'cellular' ? 'Cellular' : 'Wi-Fi');
  return net.internet ? name : `${name} (no internet)`;
}
