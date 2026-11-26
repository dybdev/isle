import { CheckCircleIcon, StarsIcon } from '@solar-icons/react/linear';
import { motion } from 'motion/react';
import type { AgentSession, AgentUsage } from '../../../lib/native';
import { native } from '../../../lib/native';
import { formatDuration, formatTokens, useAgentSessions, useAgentUsage, useHookStatus } from '../../../lib/agents';
import { useSettings } from '../../../lib/settings';
import { Spinner } from '../CompactView';

/** Coding agents: token usage on the left, live sessions with progress on the right. */
export function AgentsPanel({ now }: { now: Date }) {
  const sessions = useAgentSessions();
  const usage = useAgentUsage();
  const [hooks] = useHookStatus();

  return (
    <div className="grid h-full grid-cols-[200px_1fr] gap-2.5 px-4 pt-0.5 pb-3.5">
      <UsageCard usage={usage} now={now.getTime()} />
      <div className="no-scrollbar min-h-0 overflow-y-auto">
        {sessions.length ? (
          sessions.map((s) => <SessionCard key={s.id} session={s} now={now.getTime()} />)
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-[18px] bg-white/[0.05] px-6 text-center">
            <StarsIcon size={26} className="text-white/40" />
            <span className="text-[13.5px] font-semibold">{hooks?.connected ? 'No agent running' : 'Connect Claude Code'}</span>
            <span className="text-[12px] leading-snug text-white/50">
              {hooks?.connected
                ? 'Start a task in Claude Code and its progress shows here. You get a banner when it’s done.'
                : 'See what your agent is doing and get a banner on the island when it finishes or needs you.'}
            </span>
            {!hooks?.connected && (
              <button
                type="button"
                onClick={() => void native.openSettings('agents')}
                className="mt-1 rounded-[10px] bg-white px-3 py-1.5 text-[12px] font-bold text-black hover:bg-white/90"
              >
                Set up in Settings
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function UsageCard({ usage, now }: { usage: AgentUsage | null; now: number }) {
  const { agentBudget } = useSettings();
  const active = usage?.blockStart != null && usage.blockReset != null;
  // With a budget: share of it used. Without: how far through the 5-hour window we are.
  const pct = !active
    ? 0
    : agentBudget.block > 0
      ? Math.min(1, usage!.blockTokens / agentBudget.block)
      : Math.min(1, (now - usage!.blockStart!) / (usage!.blockReset! - usage!.blockStart!));
  const weekPct = agentBudget.week > 0 && usage ? Math.min(1, usage.weekTokens / agentBudget.week) : null;
  const hot = agentBudget.block > 0 && pct > 0.85;

  return (
    <div className="flex flex-col rounded-[18px] bg-white/[0.07] p-3.5">
      <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-white/45">5-hour window</span>
      {usage?.available ? (
        <>
          <span className="mt-1 font-display text-[26px] leading-none font-bold tabular-nums">
            {formatTokens(usage.blockTokens)}
            <span className="ml-1 text-[12px] font-semibold text-white/50">tokens</span>
          </span>
          <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/[0.12]">
            <motion.div
              className={`h-full rounded-full ${hot ? 'bg-red-400' : 'bg-(--accent)'}`}
              initial={false}
              animate={{ width: `${pct * 100}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 30 }}
            />
          </div>
          <span className="mt-1.5 text-[11.5px] font-medium text-white/55">
            {active
              ? `${agentBudget.block > 0 ? `${Math.round(pct * 100)}% of budget · ` : ''}resets in ${formatDuration(usage.blockReset! - now)}`
              : 'No active window'}
          </span>
          <div className="mt-auto flex items-center justify-between text-[12px] font-semibold">
            <span className="text-white/55">This week</span>
            <span className="tabular-nums">
              {formatTokens(usage.weekTokens)}
              {weekPct !== null && <span className="ml-1 text-white/45">{Math.round(weekPct * 100)}%</span>}
            </span>
          </div>
        </>
      ) : (
        <span className="mt-2 text-[12px] leading-snug text-white/50">{usage ? 'No Claude Code history found on this PC yet.' : 'Reading usage…'}</span>
      )}
    </div>
  );
}

const STATUS = {
  working: { label: 'Working', cls: 'bg-sky-400/15 text-sky-200' },
  waiting: { label: 'Needs you', cls: 'bg-amber-400/20 text-amber-200' },
  done: { label: 'Done', cls: 'bg-emerald-400/15 text-emerald-200' },
  idle: { label: 'Idle', cls: 'bg-white/[0.08] text-white/60' },
} as const;

function SessionCard({ session: s, now }: { session: AgentSession; now: number }) {
  const st = STATUS[s.status] ?? STATUS.idle;
  const progress = s.todosTotal > 0 ? s.todosDone / s.todosTotal : null;
  return (
    <motion.div layout className="mb-2 rounded-[16px] bg-white/[0.07] p-3">
      <div className="flex items-center gap-2">
        {s.status === 'working' ? (
          <Spinner size={18} />
        ) : s.status === 'done' ? (
          <CheckCircleIcon size={18} className="text-emerald-300" />
        ) : (
          <StarsIcon size={18} className="text-white/60" />
        )}
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold">{s.project}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
        {s.status === 'working' && <span className="shrink-0 text-[11.5px] tabular-nums text-white/45">{formatDuration(now - s.startedAt)}</span>}
      </div>
      <div className="mt-1 truncate text-[12px] text-white/60">{s.status === 'working' && s.currentTodo ? s.currentTodo : s.activity || s.prompt}</div>
      {progress !== null && (
        <div className="mt-2 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.12]">
            <motion.div
              className={`h-full rounded-full ${s.status === 'done' ? 'bg-emerald-400' : 'bg-(--accent)'}`}
              initial={false}
              animate={{ width: `${progress * 100}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 30 }}
            />
          </div>
          <span className="shrink-0 text-[11px] font-bold tabular-nums text-white/55">
            {s.todosDone}/{s.todosTotal}
          </span>
        </div>
      )}
    </motion.div>
  );
}
