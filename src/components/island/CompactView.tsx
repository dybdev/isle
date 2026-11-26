import { BoltIcon, PlugIcon, VolumeCrossIcon, VolumeLoudIcon, VolumeSmallIcon } from '@solar-icons/react/linear';
import type { Notice } from '../../lib/notices';
import type { AgentSession, MediaInfo } from '../../lib/native';
import { NoticeIcon } from './NoticeIcon';
import type { Toast } from '../../hooks/useSystem';
import { ArtThumb, View, Waveform } from './shared';

/** Live activity: mini artwork on the left, waveform on the right. */
export function CompactView({ media, artUrl }: { media: MediaInfo; artUrl: string | null }) {
  return (
    <View mode="compact">
      <div className="flex h-full items-center justify-between pl-2 pr-3.5">
        <ArtThumb src={artUrl} size={26} radius={8} />
        <Waveform playing={media.isPlaying} />
      </div>
    </View>
  );
}

/** Short banner for volume and charger changes. */
export function ToastView({ toast }: { toast: Toast }) {
  if (toast.kind === 'volume') {
    const level = toast.muted ? 0 : toast.volume;
    const Icon = toast.muted || level === 0 ? VolumeCrossIcon : level < 50 ? VolumeSmallIcon : VolumeLoudIcon;
    return (
      <View mode="compact">
        <div className="flex h-full items-center gap-3 px-3.5">
          <Icon size={18} className="shrink-0 text-white" />
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-white transition-[width] duration-300 ease-out" style={{ width: `${level}%` }} />
          </div>
          <span className="w-8 text-right text-[12px] font-semibold tabular-nums text-white/80">{toast.muted ? 'Off' : level}</span>
        </div>
      </View>
    );
  }

  const Icon = toast.pluggedIn ? BoltIcon : PlugIcon;
  return (
    <View mode="compact">
      <div className="flex h-full items-center justify-between px-3.5">
        <span className={`flex items-center gap-2 text-[12.5px] font-semibold ${toast.pluggedIn ? 'text-emerald-400' : 'text-white/80'}`}>
          <Icon size={18} />
          {toast.pluggedIn ? 'Charging' : 'On battery'}
        </span>
        <span className="text-[12.5px] font-semibold tabular-nums text-white/90">{toast.percent}%</span>
      </div>
    </View>
  );
}

/** Wider banner for a new notification. Stacked arrivals show as "+N". */
export function BannerView({ notice, more }: { notice: Notice; more: number }) {
  const source = notice.kind === 'app' ? notice.app : notice.kind === 'agent' ? notice.app : 'Isle';
  return (
    <View mode="banner">
      <div className="flex h-full items-center gap-3 pr-4 pl-3">
        <NoticeIcon notice={notice} size={36} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13.5px] font-semibold">{notice.title}</div>
          <div className="truncate text-[12px] text-white/60">
            <span className="font-semibold text-white/80">{source}</span>
            {notice.body ? ` · ${notice.body}` : ''}
          </div>
        </div>
        {more > 0 && (
          <span className="shrink-0 rounded-full bg-white/[0.14] px-2 py-0.5 text-[11.5px] font-bold tabular-nums text-white/85">+{more}</span>
        )}
      </div>
    </View>
  );
}

/** While a coding agent works: a spinner, the project, and its progress. */
export function AgentCompactView({ session }: { session: AgentSession }) {
  const waiting = session.status === 'waiting';
  return (
    <View mode="compact">
      <div className="flex h-full items-center gap-2.5 pr-3.5 pl-2.5">
        {waiting ? (
          <span className="grid size-[22px] shrink-0 place-items-center rounded-full bg-amber-400/20">
            <span className="size-2 animate-pulse rounded-full bg-amber-300" />
          </span>
        ) : (
          <Spinner />
        )}
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">
          {session.project}
          <span className="font-medium text-white/50">{waiting ? ' · needs you' : ` · ${session.activity}`}</span>
        </span>
        {session.todosTotal > 0 && !waiting && (
          <span className="shrink-0 text-[11.5px] font-bold tabular-nums text-(--accent)">
            {session.todosDone}/{session.todosTotal}
          </span>
        )}
      </div>
    </View>
  );
}

export function Spinner({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0 animate-spin" style={{ animationDuration: '0.9s' }} aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="3" />
      <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
