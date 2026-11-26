import { useMotionValue } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { native, type SystemStatus } from '../lib/native';

/**
 * Wiring for a volume slider: follows the system volume, and while dragging sends ~25 updates
 * a second (you hear the change without flooding the audio endpoint). Spread `bind` onto <Slider>.
 */
export function useVolumeSlider(status: SystemStatus | null) {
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

  const send = (v: number) => {
    pending.current = v;
    if (timer.current !== undefined) return;
    void native.setVolume(v);
    pending.current = null;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      if (pending.current !== null) send(pending.current);
    }, 40);
  };

  const shown = dragLevel ?? level;
  return {
    shown,
    muted: !!status?.muted && dragLevel === null,
    bind: {
      value,
      onDragChange: (d: boolean) => {
        dragging.current = d;
        if (!d) setDragLevel(null);
      },
      onScrub: (f: number) => {
        setDragLevel(Math.round(f * 100));
        send(Math.round(f * 100));
      },
      onCommit: (f: number) => {
        window.clearTimeout(timer.current);
        timer.current = undefined;
        pending.current = null;
        holdUntil.current = performance.now() + 600;
        void native.setVolume(Math.round(f * 100));
      },
    },
  };
}
