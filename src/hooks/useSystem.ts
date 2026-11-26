import { useEffect, useRef, useState } from 'react';
import { native, type SystemStatus } from '../lib/native';

export type Toast =
  | { id: number; kind: 'volume'; volume: number; muted: boolean }
  | { id: number; kind: 'power'; percent: number; charging: boolean; pluggedIn: boolean };

const TOAST_MS = 1800;

/**
 * Battery + volume status, plus a short-lived toast whenever volume/mute or the
 * charger state changes (not on first load).
 */
export function useSystem() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const prev = useRef<SystemStatus | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const nextId = useRef(1);

  useEffect(() => {
    let live = true;

    const show = (t: Toast) => {
      setToast(t);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setToast(null), TOAST_MS);
    };

    const apply = (s: SystemStatus) => {
      if (!live) return;
      const p = prev.current;
      if (p) {
        if (p.volume !== s.volume || p.muted !== s.muted) {
          show({ id: nextId.current++, kind: 'volume', volume: s.volume, muted: s.muted });
        } else if (s.battery && p.battery && p.battery.pluggedIn !== s.battery.pluggedIn) {
          show({ id: nextId.current++, kind: 'power', ...s.battery });
        }
      }
      prev.current = s;
      setStatus(s);
    };

    const off = native.onSystem(apply);
    native.systemSnapshot().then((s) => {
      if (s && !prev.current) apply(s);
    });
    return () => {
      live = false;
      off();
      window.clearTimeout(timer.current);
    };
  }, []);

  return { status, toast };
}
