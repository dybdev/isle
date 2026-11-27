import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { isTauri, native, type IslandRect } from '../lib/native';

/**
 * Sends the pill's bounding rect to Rust every time it changes, checked once per animation
 * frame so click-through stays accurate while the pill springs between sizes.
 * While `enabled` is false (island hidden) an empty rect is sent, which makes the whole
 * window click-through so whatever is underneath (browser tabs) stays usable.
 */
export function useReportBounds(
  source: RefObject<HTMLElement | null> | (() => IslandRect | null),
  enabled = true,
) {
  const read = useRef(source);
  read.current = source;
  useEffect(() => {
    if (!enabled) {
      void native.reportBounds({ x: 0, y: 0, width: 0, height: 0 });
      return;
    }
    let raf = 0;
    let last = '';
    const loop = () => {
      const src = read.current;
      const r = typeof src === 'function' ? src() : (src.current?.getBoundingClientRect() ?? null);
      if (r) {
        const key = `${r.x.toFixed(1)}|${r.y.toFixed(1)}|${r.width.toFixed(1)}|${r.height.toFixed(1)}`;
        if (key !== last) {
          last = key;
          void native.reportBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [enabled]);
}

/**
 * Auto-hide timer. The island stays while `hold` is true (hovered, open, dragging); once
 * released it hides `delayMs` later. `poke()` shows it again and restarts the countdown
 * (track change, volume toast, top-edge touch). `delayMs` of 0 disables hiding.
 */
export function useAutoHide(delayMs: number, hold: boolean) {
  const [shown, setShown] = useState(true);
  const timer = useRef<number | undefined>(undefined);

  const poke = useCallback(() => {
    setShown(true);
    window.clearTimeout(timer.current);
    if (delayMs > 0) timer.current = window.setTimeout(() => setShown(false), delayMs);
  }, [delayMs]);

  useEffect(() => {
    if (hold || delayMs <= 0) {
      window.clearTimeout(timer.current);
      setShown(true);
      return;
    }
    poke();
    return () => window.clearTimeout(timer.current);
  }, [hold, delayMs, poke]);

  return { visible: delayMs <= 0 || hold || shown, poke };
}

/**
 * Calls `onReveal` when the cursor rests on the top screen edge above the island for
 * `dwellMs`. The short dwell keeps a quick flick to a browser tab from popping the island out.
 */
export function useEdgeReveal(onReveal: () => void, dwellMs = 160) {
  const cb = useRef(onReveal);
  cb.current = onReveal;
  useEffect(() => {
    let timer: number | undefined;
    const off = native.onEdge((atEdge) => {
      window.clearTimeout(timer);
      if (atEdge) timer = window.setTimeout(() => cb.current(), dwellMs);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [dwellMs]);
}

/* A drag in progress (seek or volume). Keeps the card open and tells Rust to keep the cursor. */
let grabbing = false;
const grabListeners = new Set<() => void>();

export function setGrabbing(active: boolean) {
  if (grabbing === active) return;
  grabbing = active;
  void native.setGrab(active);
  grabListeners.forEach((l) => l());
}

export function useGrabbing(): boolean {
  return useSyncExternalStore(
    (l) => {
      grabListeners.add(l);
      return () => grabListeners.delete(l);
    },
    () => grabbing,
  );
}

/**
 * Hover state with intent delays: opens after `enterMs`, closes after `leaveMs`.
 * In Tauri the source of truth is the backend hit-test (`island://hover`), because the window
 * ignores the cursor while it is outside the pill. In a browser, DOM mouse events are used.
 */
export function useIslandHover(enterMs = 60, leaveMs = 220) {
  const [hovered, setHovered] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const set = (over: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHovered(over), over ? enterMs : leaveMs);
  };

  useEffect(() => {
    if (!isTauri) return;
    const off = native.onHover(set);
    return () => {
      off();
      window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const domHandlers = isTauri
    ? {}
    : { onMouseEnter: () => set(true), onMouseLeave: () => set(false) };

  return { hovered, domHandlers };
}

/* A text field in the island is in use: it keeps the card open and holds keyboard focus. */
let typing = false;
const typingListeners = new Set<() => void>();

export function setTyping(active: boolean) {
  if (typing === active) return;
  typing = active;
  void native.setKeyboardFocus(active);
  typingListeners.forEach((l) => l());
}

export function useTyping(): boolean {
  return useSyncExternalStore(
    (l) => {
      typingListeners.add(l);
      return () => typingListeners.delete(l);
    },
    () => typing,
  );
}

/** Spread onto an <input> in an overlay so it can receive the keyboard (overlays don't take focus otherwise). */
export const textFieldProps = {
  onPointerDown: () => setTyping(true),
  onFocus: () => setTyping(true),
  onBlur: () => setTyping(false),
  onKeyDown: (e: { key: string; currentTarget: HTMLElement }) => {
    if (e.key === 'Escape') e.currentTarget.blur();
  },
};

/** True while a fullscreen game, video or presentation is in front (overlays step aside). */
export function useFullscreen(): boolean {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    let current = true;
    let receivedEvent = false;
    const off = native.onFullscreen((active) => {
      receivedEvent = true;
      setFullscreen(active);
    });
    void native.fullscreenSnapshot().then((active) => {
      if (current && !receivedEvent) setFullscreen(active);
    });
    return () => {
      current = false;
      off();
    };
  }, []);
  return fullscreen;
}

/** Ticks every second, aligned to the wall clock. */
export function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let id: number;
    const schedule = () => {
      id = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, 1000 - (Date.now() % 1000) + 5);
    };
    schedule();
    return () => window.clearTimeout(id);
  }, []);
  return now;
}
