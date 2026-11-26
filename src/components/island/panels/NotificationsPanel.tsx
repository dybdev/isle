import { AltArrowUpIcon, BellIcon, CloseIcon } from '@solar-icons/react/linear';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { clearNotices, dismissGroup, dismissNotice, groupKey, markAllRead, timeAgo, useNotices, type Notice } from '../../../lib/notices';
import { NoticeIcon } from '../NoticeIcon';
import { Empty } from './common';

/** Every notification, stacked by app: the newest on top, the rest peeking out behind. Click a stack to open it. */
export function NotificationsPanel({ now }: { now: Date }) {
  const notices = useNotices();
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    markAllRead();
  }, [notices.length]);

  const groups = useMemo(() => {
    const map = new Map<string, Notice[]>();
    for (const n of notices) {
      const k = groupKey(n);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(n);
    }
    return [...map.entries()].sort((a, b) => b[1][0].time - a[1][0].time);
  }, [notices]);

  if (!notices.length) {
    return <Empty icon={<BellIcon size={32} />} title="You're all caught up" hint="Windows notifications, finished agents and reminders show up here." />;
  }

  return (
    <div className="flex h-full flex-col px-4 pt-0.5 pb-3">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[13px] font-bold text-white/85">
          Notifications <span className="ml-1 text-white/45">{notices.length}</span>
        </span>
        <button type="button" onClick={clearNotices} className="rounded-[9px] px-2 py-1 text-[12px] font-semibold text-white/55 transition-colors hover:bg-white/[0.08] hover:text-white">
          Clear all
        </button>
      </div>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence initial={false}>
          {groups.map(([key, items]) =>
            open === key ? (
              <motion.div key={key} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mb-2">
                <div className="mb-1 flex items-center justify-between px-1">
                  <span className="text-[12px] font-bold text-white/70">{sourceName(items[0])}</span>
                  <span className="flex gap-1">
                    <SmallButton label="Show less" onClick={() => setOpen(null)}>
                      <AltArrowUpIcon size={14} />
                    </SmallButton>
                    <SmallButton label="Clear" onClick={() => dismissGroup(key)}>
                      <CloseIcon size={14} />
                    </SmallButton>
                  </span>
                </div>
                {items.map((n) => (
                  <Card key={n.id} notice={n} now={now} onDismiss={() => dismissNotice(n.id)} />
                ))}
              </motion.div>
            ) : (
              <motion.div
                key={key}
                layout
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: 40 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className={`relative ${items.length > 1 ? 'mb-4' : 'mb-2'}`}
              >
                {/* Cards peeking out behind the top one. */}
                {items.length > 2 && <span className="absolute inset-x-6 -bottom-[10px] h-6 rounded-b-[14px] bg-white/[0.035]" />}
                {items.length > 1 && <span className="absolute inset-x-3 -bottom-[5px] h-6 rounded-b-[14px] bg-white/[0.06]" />}
                <Card
                  notice={items[0]}
                  now={now}
                  count={items.length}
                  onOpen={items.length > 1 ? () => setOpen(key) : undefined}
                  onDismiss={() => (items.length > 1 ? dismissGroup(key) : dismissNotice(items[0].id))}
                />
              </motion.div>
            ),
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function sourceName(n: Notice): string {
  return n.app ?? 'Isle';
}

function Card({ notice, now, count = 1, onOpen, onDismiss }: { notice: Notice; now: Date; count?: number; onOpen?: () => void; onDismiss: () => void }) {
  return (
    <div
      role={onOpen ? 'button' : undefined}
      onClick={onOpen}
      className={`group relative mb-1.5 flex items-center gap-3 rounded-[14px] bg-white/[0.08] px-3 py-2.5 ${onOpen ? 'cursor-pointer hover:bg-white/[0.11]' : ''}`}
    >
      <NoticeIcon notice={notice} size={30} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-semibold">{notice.title}</span>
          {count > 1 && <span className="shrink-0 rounded-full bg-white/[0.12] px-1.5 text-[10.5px] font-bold tabular-nums text-white/75">{count}</span>}
        </div>
        <div className="truncate text-[12px] text-white/55">
          <span className="text-white/70">{sourceName(notice)}</span>
          {notice.body ? ` · ${notice.body}` : ''}
        </div>
      </div>
      <span className="shrink-0 text-[11.5px] tabular-nums text-white/40 group-hover:hidden">{timeAgo(notice.time, now.getTime())}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
        className="hidden size-6 shrink-0 place-items-center rounded-[8px] text-white/60 hover:bg-white/[0.1] hover:text-white group-hover:grid"
      >
        <CloseIcon size={14} />
      </button>
    </div>
  );
}

function SmallButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="grid size-6 place-items-center rounded-[8px] text-white/55 hover:bg-white/[0.1] hover:text-white">
      {children}
    </button>
  );
}
