import { useEffect, useState } from 'react';
import { native, type AgentSession, type AgentUsage, type HookStatus } from './native';

/** Live coding-agent sessions (Claude Code via its hooks). */
export function useAgentSessions(): AgentSession[] {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  useEffect(() => {
    let got = false;
    const off = native.onAgentSessions((s) => {
      got = true;
      setSessions(s);
    });
    void native.agentSessions().then((s) => !got && setSessions(s));
    return off;
  }, []);
  return sessions;
}

/** Token usage, refreshed every 30 s while mounted. */
export function useAgentUsage(): AgentUsage | null {
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  useEffect(() => {
    const load = () => void native.agentUsage().then(setUsage);
    load();
    const id = window.setInterval(load, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return usage;
}

export function useHookStatus(): [HookStatus | null, () => void] {
  const [status, setStatus] = useState<HookStatus | null>(null);
  const refresh = () => void native.claudeHookStatus().then(setStatus);
  useEffect(refresh, []);
  return [status, refresh];
}

export const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code' };
export const agentName = (id: string) => AGENT_NAMES[id] ?? id;

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export function formatDuration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
