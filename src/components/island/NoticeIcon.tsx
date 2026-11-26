import { AlarmIcon, BellIcon, BoltIcon, CheckCircleIcon, MusicNoteIcon, StarsIcon } from '@solar-icons/react/linear';
import type { Notice, NoticeKind } from '../../lib/notices';
import { useIcon } from '../../dock/useDock';

const KIND_ICON: Record<NoticeKind, typeof BellIcon> = {
  reminder: AlarmIcon,
  power: BoltIcon,
  media: MusicNoteIcon,
  info: StarsIcon,
  app: BellIcon,
  agent: StarsIcon,
};

/** The source's icon: the app's own icon for Windows notifications, a glyph otherwise. */
export function NoticeIcon({ notice, size = 32 }: { notice: Notice; size?: number }) {
  const appIcon = useIcon(notice.kind === 'app' && notice.aumid ? `shell:AppsFolder\${notice.aumid}` : null);
  if (appIcon) return <img src={appIcon} alt="" draggable={false} className="shrink-0 object-contain" style={{ width: size, height: size }} />;

  const agentDone = notice.kind === 'agent' && notice.tone === 'done';
  const agentAsk = notice.kind === 'agent' && notice.tone === 'attention';
  const Icon = agentDone ? CheckCircleIcon : KIND_ICON[notice.kind];
  const tone = agentDone ? 'bg-emerald-400 text-black' : agentAsk ? 'bg-amber-300 text-black' : 'bg-(--accent) text-black';
  return (
    <span className={`grid shrink-0 place-items-center rounded-[30%] ${tone}`} style={{ width: size, height: size }}>
      <Icon size={Math.round(size * 0.5)} />
    </span>
  );
}
