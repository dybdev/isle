import {
  AddCircleIcon, BatteryChargeIcon, BatteryFullIcon, BatteryHalfIcon, BatteryLowIcon, BellIcon,
  CloudIcon, CloudRainIcon, CloudSnowfallIcon, CloudStormIcon, FogIcon, GlobalIcon, MonitorIcon, SunIcon,
} from '@solar-icons/react/linear';
import { motion } from 'motion/react';
import type { SystemStatus } from '../../../lib/native';
import { native } from '../../../lib/native';
import { useSettings, type PanelId } from '../../../lib/settings';
import { sortReminders, toggleReminder, useReminders } from '../../../lib/reminders';
import { useNotices } from '../../../lib/notices';
import { describeWeather, useWeather } from '../../../lib/weather';
import { Tile } from './common';

interface Props {
  now: Date;
  status: SystemStatus | null;
  onTab: (id: PanelId) => void;
}

/** 2×2 widgets: clock + world clock, to-do, weather, power. Bell in the middle opens notifications. */
export function WidgetsPanel({ now, status, onTab }: Props) {
  const unread = useNotices().filter((n) => !n.read).length;
  return (
    <div className="relative grid h-full grid-cols-2 grid-rows-2 gap-2.5 px-4 pt-0.5 pb-3.5">
      <ClockTile now={now} />
      <TodoTile onOpen={() => onTab('reminders')} />
      <WeatherTile />
      <PowerTile status={status} />

      <motion.button
        type="button"
        aria-label="Notifications"
        title="Notifications"
        onClick={() => onTab('notifications')}
        whileTap={{ scale: 0.9 }}
        className="absolute top-1/2 left-1/2 grid size-11 -translate-x-1/2 -translate-y-[calc(50%+6px)] place-items-center rounded-full border-[5px] border-black bg-[#2a2a2e] text-white/85 transition-colors hover:bg-[#36363b]"
      >
        <BellIcon size={18} />
        {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-(--accent)" />}
      </motion.button>
    </div>
  );
}

function ClockTile({ now }: { now: Date }) {
  const { worldClock } = useSettings();
  const [time, ampm] = splitTime(now);
  let other = '';
  try {
    other = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: worldClock.timeZone });
  } catch {
    other = '—';
  }
  return (
    <Tile className="flex flex-col justify-between p-3.5">
      <div className="flex items-start justify-between">
        <span className="font-display text-[34px] leading-none font-bold tabular-nums">
          {time}
          <span className="ml-1 text-[13px] font-semibold text-white/60">{ampm}</span>
        </span>
        <span className="text-[12.5px] font-bold tracking-wide">{now.toLocaleDateString([], { weekday: 'short' }).toUpperCase()}</span>
      </div>
      <div className="flex items-center justify-between text-[12.5px] font-medium text-white/75">
        <span className="flex items-center gap-1.5">
          <GlobalIcon size={14} />
          {worldClock.label}
        </span>
        <span className="tabular-nums">{other}</span>
      </div>
    </Tile>
  );
}

function splitTime(d: Date): [string, string] {
  const s = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const m = s.match(/^(.*?)\s*([AP]M)$/i);
  return m ? [m[1], m[2].toUpperCase()] : [s, ''];
}

function TodoTile({ onOpen }: { onOpen: () => void }) {
  const open = sortReminders(useReminders()).filter((r) => !r.done);
  return (
    <Tile className="flex flex-col p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-[13.5px] font-bold">
          To do <span className="ml-1 text-white/55">{open.length}</span>
        </span>
        <button
          type="button"
          aria-label="Add a reminder"
          title="Add a reminder"
          onClick={onOpen}
          className="grid size-7 place-items-center rounded-[9px] bg-white/[0.08] transition-colors hover:bg-white/[0.16]"
        >
          <AddCircleIcon size={16} />
        </button>
      </div>
      <div className="mt-1.5 flex flex-col gap-1">
        {open.slice(0, 2).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => toggleReminder(r.id)}
            className="flex min-w-0 items-center gap-2 rounded-lg text-left text-[13px] font-medium text-white/90 transition-colors hover:text-white"
          >
            <span className="size-4 shrink-0 rounded-full border-[1.5px] border-white/50" />
            <span className="truncate">{r.text}</span>
          </button>
        ))}
        {open.length === 0 && <span className="text-[12.5px] text-white/45">Nothing to do. Nice.</span>}
      </div>
    </Tile>
  );
}

const WEATHER_STYLE = {
  clear: { Icon: SunIcon, tint: 'from-amber-500/45 via-amber-700/15 to-transparent', icon: 'text-amber-300' },
  cloud: { Icon: CloudIcon, tint: 'from-slate-300/25 via-slate-500/10 to-transparent', icon: 'text-slate-200' },
  fog: { Icon: FogIcon, tint: 'from-slate-300/20 via-slate-500/10 to-transparent', icon: 'text-slate-200' },
  rain: { Icon: CloudRainIcon, tint: 'from-sky-500/35 via-sky-800/15 to-transparent', icon: 'text-sky-300' },
  snow: { Icon: CloudSnowfallIcon, tint: 'from-cyan-200/25 via-cyan-600/10 to-transparent', icon: 'text-cyan-100' },
  storm: { Icon: CloudStormIcon, tint: 'from-violet-500/35 via-violet-800/15 to-transparent', icon: 'text-violet-200' },
} as const;

function WeatherTile() {
  const { weatherCity } = useSettings();
  const { weather, loading } = useWeather(weatherCity);

  if (!weatherCity || (!loading && !weather)) {
    return (
      <Tile className="flex flex-col items-start justify-between p-3.5" onClick={() => void native.openSettings('widgets')}>
        <SunIcon size={26} className="text-amber-300" />
        <span className="text-[12.5px] leading-snug text-white/70">
          {weatherCity ? `Couldn't find “${weatherCity}”.` : 'Weather'} <span className="text-white/45">Set a city in Settings.</span>
        </span>
      </Tile>
    );
  }
  if (!weather) {
    return <Tile className="grid place-items-center p-3.5 text-[12.5px] text-white/50">Loading weather…</Tile>;
  }

  const { label, kind } = describeWeather(weather.code);
  const st = WEATHER_STYLE[kind];
  return (
    <div className={`flex flex-col justify-between overflow-hidden rounded-[18px] bg-white/[0.07] bg-gradient-to-br p-3.5 ${st.tint}`}>
      <div className="flex items-center gap-2.5">
        <st.Icon size={30} className={st.icon} />
        <span className="font-display text-[32px] leading-none font-bold tabular-nums">{weather.temp}°</span>
      </div>
      <div className="flex items-center justify-between text-[12.5px] font-medium text-white/80">
        <span className="truncate">
          {label} · {weather.city}
        </span>
        <span className="shrink-0 tabular-nums">
          H {weather.high}° L {weather.low}°
        </span>
      </div>
    </div>
  );
}

function PowerTile({ status }: { status: SystemStatus | null }) {
  const b = status?.battery;
  const Icon = !b ? MonitorIcon : b.charging || b.pluggedIn ? BatteryChargeIcon : b.percent > 70 ? BatteryFullIcon : b.percent > 30 ? BatteryHalfIcon : BatteryLowIcon;
  const pct = b?.percent ?? 100;
  const color = !b || b.pluggedIn ? 'bg-emerald-400' : pct <= 20 ? 'bg-red-400' : 'bg-white';
  return (
    <Tile className="flex items-center gap-3 p-3.5">
      <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold">
        <Icon size={18} className="shrink-0 text-white/75" />
        This PC
      </span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.12]">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`text-[13.5px] font-bold tabular-nums ${!b || b.pluggedIn ? 'text-emerald-300' : ''}`}>{b ? `${pct}%` : 'AC'}</span>
    </Tile>
  );
}
