import { motion, useMotionValue } from 'motion/react';
import { AltArrowLeftIcon, AltArrowRightIcon, SettingsIcon, VolumeCrossIcon, VolumeLoudIcon, VolumeSmallIcon } from '@solar-icons/react/linear';
import { forwardRef, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { native, type SystemStatus } from '../lib/native';
import { Slider } from '../components/island/Slider';
import { BatteryGlyph, NetworkIcon, networkLabel, type PanelKind } from './DockStatus';

interface PopoverProps {
  /** Centre x of the button the panel belongs to. */
  x: number;
  /** Distance from the bottom of the window to the panel's bottom edge. */
  bottom: number;
  width?: number;
  children: ReactNode;
}

/** Dark panel that opens above the dock, anchored to a status button. */
export const DockPopover = forwardRef<HTMLDivElement, PopoverProps>(function DockPopover({ x, bottom, width: preferredWidth = 300, children }, ref) {
  const width = Math.min(preferredWidth, window.innerWidth - 16);
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, x - width / 2));
  return (
    <motion.div
      ref={ref}
      role="dialog"
      className="pointer-events-auto fixed z-20 overflow-y-auto overscroll-contain rounded-2xl border border-white/12 bg-[rgba(24,24,28,0.96)] p-3.5 text-white shadow-[0_16px_44px_rgba(0,0,0,0.5)] [scrollbar-color:#62626b_transparent] [scrollbar-width:thin]"
      style={{ left, bottom, width, maxHeight: `calc(100vh - ${bottom + 8}px)` }}
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.1 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </motion.div>
  );
});

export function PanelContent({ kind, status, now }: { kind: Exclude<PanelKind, 'tray'>; status: SystemStatus | null; now: Date }) {
  switch (kind) {
    case 'volume':
      return <VolumePanel status={status} />;
    case 'network':
      return <NetworkPanel status={status} />;
    case 'battery':
      return <BatteryPanel status={status} />;
    case 'calendar':
      return <CalendarPanel now={now} />;
  }
}

function Title({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <span className="text-[13px] font-bold text-white/90">{children}</span>
      {right}
    </div>
  );
}

function SettingsLink({ label, uri }: { label: string; uri: string }) {
  return (
    <button
      type="button"
      onClick={() => void native.dockLaunch(uri)}
      className="mt-3 flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-[12px] font-semibold text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white"
    >
      <SettingsIcon size={15} />
      {label}
    </button>
  );
}

/* ---------- Sound ---------- */

function VolumePanel({ status }: { status: SystemStatus | null }) {
  const level = status?.muted ? 0 : (status?.volume ?? 0);
  const value = useMotionValue(level / 100);
  const [dragLevel, setDragLevel] = useState<number | null>(null);
  const dragging = useRef(false);
  const holdUntil = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<number | null>(null);

  useEffect(() => {
    if (!dragging.current && performance.now() > holdUntil.current) value.set(level / 100);
  }, [level, value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // ~25 updates/s while dragging: you hear the change, the audio endpoint isn't flooded.
  const sendThrottled = (v: number) => {
    pending.current = v;
    if (timer.current !== undefined) return;
    void native.setVolume(v);
    pending.current = null;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      if (pending.current !== null) sendThrottled(pending.current);
    }, 40);
  };

  const shown = dragLevel ?? level;
  const Icon = shown === 0 ? VolumeCrossIcon : shown < 50 ? VolumeSmallIcon : VolumeLoudIcon;

  return (
    <div>
      <Title right={<span className="text-[12px] font-semibold tabular-nums text-white/55">{status?.muted && dragLevel === null ? 'Muted' : `${shown}%`}</span>}>Sound</Title>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void native.toggleMute()}
          title={status?.muted ? 'Unmute' : 'Mute'}
          aria-label={status?.muted ? 'Unmute' : 'Mute'}
          className={`grid size-9 shrink-0 place-items-center rounded-full transition-colors ${status?.muted ? 'bg-white text-black' : 'bg-white/[0.1] text-white hover:bg-white/[0.16]'}`}
        >
          <Icon size={18} />
        </button>
        <Slider
          className="flex-1"
          label="Volume"
          value={value}
          thumb={[24, 16]}
          track={7}
          onDragChange={(d) => {
            dragging.current = d;
            if (!d) setDragLevel(null);
          }}
          onScrub={(f) => {
            setDragLevel(Math.round(f * 100));
            sendThrottled(Math.round(f * 100));
          }}
          onCommit={(f) => {
            window.clearTimeout(timer.current);
            timer.current = undefined;
            pending.current = null;
            holdUntil.current = performance.now() + 600;
            void native.setVolume(Math.round(f * 100));
          }}
        />
      </div>
      <SettingsLink label="Sound settings" uri="ms-settings:sound" />
    </div>
  );
}

/* ---------- Network ---------- */

function NetworkPanel({ status }: { status: SystemStatus | null }) {
  const net = status?.network;
  const connected = !!net && net.kind !== 'none';
  const kind = !net || net.kind === 'none' ? 'Offline' : net.kind === 'wifi' ? 'Wi-Fi' : net.kind === 'ethernet' ? 'Ethernet' : 'Cellular';
  const detail = !connected ? 'Not connected' : net.internet ? 'Connected, internet access' : 'Connected, no internet';
  return (
    <div>
      <Title>Network</Title>
      <div className="flex items-center gap-3 rounded-xl bg-white/[0.06] p-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-full ${connected ? 'bg-sky-400/20 text-sky-200' : 'bg-white/[0.08] text-white/50'}`}>
          <NetworkIcon net={net} size={20} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold">{connected ? networkLabel(net).replace(' (no internet)', '') : kind}</div>
          <div className="text-[11.5px] text-white/50">
            {connected ? `${kind} · ` : ''}
            {detail}
            {net?.bars != null && connected ? ` · ${net.bars}/5 bars` : ''}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => void native.dockLaunch('ms-availablenetworks:')}
        className="mt-3 flex h-8 w-full items-center justify-center rounded-xl bg-white/[0.1] text-[12px] font-semibold transition-colors hover:bg-white/[0.16]"
      >
        Show available networks
      </button>
      <SettingsLink label="Network & internet settings" uri="ms-settings:network" />
    </div>
  );
}

/* ---------- Battery ---------- */

function BatteryPanel({ status }: { status: SystemStatus | null }) {
  const b = status?.battery;
  if (!b) return <Title>No battery</Title>;
  return (
    <div>
      <Title right={<span className="text-[12px] font-semibold text-white/55">{b.charging ? 'Charging' : b.pluggedIn ? 'Plugged in' : 'On battery'}</span>}>Battery</Title>
      <div className="flex items-center gap-3">
        <BatteryGlyph battery={b} size={28} />
        <span className="text-[26px] font-bold tabular-nums">{b.percent}%</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.12]">
        <div
          className={`h-full rounded-full ${b.pluggedIn ? 'bg-emerald-400' : b.percent <= 20 ? 'bg-red-400' : 'bg-white'}`}
          style={{ width: `${b.percent}%` }}
        />
      </div>
      <SettingsLink label="Power & battery settings" uri="ms-settings:batterysaver" />
    </div>
  );
}

/* ---------- Calendar ---------- */

function CalendarPanel({ now }: { now: Date }) {
  const [offset, setOffset] = useState(0);
  const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);

  const weekdays = useMemo(() => {
    // Locale-aware short names, week starting Monday.
    const monday = new Date(2024, 0, 1);
    return Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), 0, 1 + i).toLocaleDateString([], { weekday: 'narrow' }));
  }, []);

  const cells = useMemo(() => {
    const first = (month.getDay() + 6) % 7; // Monday = 0
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const out: (number | null)[] = Array(first).fill(null);
    for (let d = 1; d <= days; d++) out.push(d);
    while (out.length % 7) out.push(null);
    return out;
  }, [month.getFullYear(), month.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps

  const isToday = (d: number) => offset === 0 && d === now.getDate();

  return (
    <div>
      <div className="mb-3">
        <div className="text-[28px] font-bold leading-none tabular-nums">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
        <div className="mt-1 text-[12px] font-medium text-white/55">
          {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </div>
      </div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-bold">{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</span>
        <span className="flex gap-1">
          <NavButton label="Previous month" onClick={() => setOffset((o) => o - 1)}>
            <AltArrowLeftIcon size={15} />
          </NavButton>
          <NavButton label="Next month" onClick={() => setOffset((o) => o + 1)}>
            <AltArrowRightIcon size={15} />
          </NavButton>
        </span>
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center text-[11.5px]">
        {weekdays.map((w, i) => (
          <span key={i} className="pb-1 font-semibold text-white/40">
            {w}
          </span>
        ))}
        {cells.map((d, i) => (
          <span
            key={i}
            className={`mx-auto grid size-8 place-items-center rounded-full tabular-nums ${
              d === null ? '' : isToday(d) ? 'bg-white font-bold text-black' : 'text-white/85'
            }`}
          >
            {d ?? ''}
          </span>
        ))}
      </div>
      <SettingsLink label="Date & time settings" uri="ms-settings:dateandtime" />
    </div>
  );
}

function NavButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white"
    >
      {children}
    </button>
  );
}
