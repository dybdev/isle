import type { MediaInfo, SystemStatus } from '../../lib/native';
import { ArtThumb, View, formatClock } from './shared';

/** Resting pill: the time on the left; paused-track art or a battery dot on the right. */
export function IdleView({ now, media, artUrl, status }: { now: Date; media: MediaInfo | null; artUrl: string | null; status: SystemStatus | null }) {
  const battery = status?.battery;
  const low = battery && battery.percent <= 20 && !battery.pluggedIn;

  return (
    <View mode="idle">
      <div className="flex h-full items-center justify-between px-3.5">
        <span className="text-[12.5px] font-semibold tabular-nums tracking-wide text-white/90">{formatClock(now)}</span>
        {media ? (
          <ArtThumb src={artUrl} size={18} radius={5} />
        ) : battery ? (
          <span className="flex items-center gap-1.5 text-[11.5px] font-semibold tabular-nums text-white/55">
            {battery.percent}%
            <span className={`size-1.5 rounded-full ${battery.pluggedIn ? 'bg-emerald-400' : low ? 'bg-red-400' : 'bg-white/45'}`} />
          </span>
        ) : (
          <span className="size-1.5 rounded-full bg-white/40" />
        )}
      </div>
    </View>
  );
}
