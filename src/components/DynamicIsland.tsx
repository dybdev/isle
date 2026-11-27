import { AnimatePresence, motion, useSpring, useTransform, type Transition } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { isTauri, native } from '../lib/native';
import { agentName, useAgentSessions } from '../lib/agents';
import { updateSettings, useSettings, type PanelId, type Surface } from '../lib/settings';
import { getReminders, markNotified } from '../lib/reminders';
import { pushNotice, useNotices, type Notice } from '../lib/notices';
import { useMedia } from '../hooks/useMedia';
import { useSystem, type Toast } from '../hooks/useSystem';
import {
  useAutoHide, useClock, useEdgeReveal, useFullscreen, useGrabbing, useIslandHover, useReportBounds, useTyping,
} from '../hooks/useIsland';
import { useAccent } from '../hooks/useAccent';
import { HIDDEN_ISLAND, ISLAND_SPRING, NOTCH, SIZES, notchPath, type IslandMode } from './island/shared';
import { IdleView } from './island/IdleView';
import { AgentCompactView, BannerView, CompactView, ToastView } from './island/CompactView';
import { ExpandedView } from './island/ExpandedView';
import { LiquidGlass } from './LiquidGlass';

/**
 * Preview overrides for the browser build only, e.g. `?mode=expanded`, `?tab=widgets`,
 * `?toast=volume`, `?media=none`, `?style=notch`, `?hide=0`. Ignored inside Tauri.
 */
const preview = isTauri ? new URLSearchParams() : new URLSearchParams(window.location.search);

/** Gap between the screen edge and the floating island. */
const ISLAND_TOP = 8;
const BANNER_MS = 4500;

const HIDE_SPRING: Transition = { type: 'spring', stiffness: 320, damping: 34, mass: 0.9 };

const SURFACE: Record<Surface, string> = {
  black: '#000',
  graphite: '#1c1c20',
  glass: 'transparent',
  tinted: 'color-mix(in oklab, var(--accent) 26%, #060607)',
};

export function DynamicIsland() {
  const settings = useSettings();
  const notch = settings.style === 'notch';
  const { media: liveMedia, artUrl, patch } = useMedia();
  const { status, toast: liveToast } = useSystem();
  const { hovered, domHandlers } = useIslandHover();
  const grabbing = useGrabbing();
  const typing = useTyping();
  const now = useClock();
  const fullscreen = useFullscreen();
  const pillRef = useRef<HTMLDivElement>(null);
  const banner = useBanner();
  const sessions = useAgentSessions();
  const activeAgent = sessions.find((s) => s.status === 'waiting') ?? sessions.find((s) => s.status === 'working') ?? null;

  // Click opens the card; it closes once the cursor has left (unless you're typing in it).
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    if (!hovered) setPinned(false);
  }, [hovered]);

  const media = preview.get('media') === 'none' ? null : liveMedia;
  const toast = previewToast(preview.get('toast'), status) ?? liveToast;
  const artAccent = useAccent(artUrl);
  const accent = settings.accent === 'auto' ? artAccent : settings.accent;

  // Tabs: remember the last one; fall back to the first enabled tab.
  const tab: PanelId = (preview.get('tab') as PanelId) ?? (settings.panels.includes(settings.lastPanel) ? settings.lastPanel : settings.panels[0]);
  const setTab = (id: PanelId) => updateSettings({ lastPanel: id });

  const forced = preview.get('mode') as IslandMode | null;
  const isForced = !!forced && forced in SIZES;
  const open = hovered || pinned || grabbing || typing;
  const mode: IslandMode = isForced
    ? forced
    : open
      ? 'expanded'
      : banner
        ? 'banner'
        : toast || activeAgent || media?.isPlaying
          ? 'compact'
          : 'idle';

  // Auto-hide: stays while open; otherwise slides away after the configured delay.
  const { visible, poke } = useAutoHide(settings.hideAfterMs, open || isForced || !!preview.get('toast') || !!banner);
  useEdgeReveal(poke);
  useEffect(() => native.onReveal((target) => {
    if (target === 'island' || target === 'all') poke();
  }), [poke]);

  // New activity brings it back for one more countdown.
  const trackKey = media ? `${media.sourceApp}|${media.title}|${media.artist}` : '';
  useEffect(() => {
    if (trackKey) poke();
  }, [trackKey, poke]);
  useEffect(() => {
    if (media) poke();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.isPlaying]);
  useEffect(() => {
    if (toast) poke();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id]);

  useNoticeSources(trackKey, media?.title, media?.artist, liveToast);

  // "Hide while gaming" lives in the backend's fullscreen check (it covers the dock too).
  const gameApps = settings.gaming.apps.join('|');
  useEffect(() => {
    void native.setGameRules(settings.gaming.hide, settings.gaming.apps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.gaming.hide, gameApps]);

  // Both the island and the small reveal tab accept clicks. In fullscreen, pass all clicks through.
  useReportBounds(pillRef, !fullscreen);

  /* ---------- Geometry: springs drive width, height, corners and the notch outline ---------- */
  const indicator = HIDDEN_ISLAND[settings.style];
  const size = SIZES[mode];
  const round = settings.roundness;
  const target = visible
    ? {
        width: size.width,
        height: size.height,
        radius: Math.max(6, (notch ? NOTCH[mode].radius : size.radius) * round),
        flare: notch ? NOTCH[mode].flare : 0,
      }
    : { width: indicator.width, height: indicator.height, radius: indicator.radius, flare: indicator.flare };
  const spring = visible ? ISLAND_SPRING : HIDE_SPRING;
  const w = useSpring(target.width, spring as object);
  const h = useSpring(target.height, spring as object);
  const r = useSpring(target.radius, spring as object);
  const f = useSpring(target.flare, spring as object);
  useEffect(() => {
    w.set(target.width);
    h.set(target.height);
    r.set(target.radius);
    f.set(target.flare);
  }, [target.width, target.height, target.radius, target.flare, w, h, r, f]);

  // Whole, even pixels only: the pill is centred, so an odd or fractional width puts its content
  // on half pixels and the tab icons visibly jitter as the spring settles.
  const evenW = useTransform(() => 2 * Math.round(w.get() / 2));
  const wholeF = useTransform(() => Math.round(f.get()));
  const wholeH = useTransform(() => Math.round(h.get()));
  const outerWidth = useTransform(() => evenW.get() + 2 * wholeF.get());
  const outline = useTransform(() => notchPath(evenW.get(), wholeH.get(), r.get(), wholeF.get()));
  const clip = useTransform(() => (notch ? `path('${outline.get()}')` : 'none'));
  const inset = useTransform(() => (notch ? wholeF.get() : 0));

  const glass = settings.surface === 'glass';
  const glow = visible && mode === 'expanded' && artUrl && media ? (tab === 'music' ? (glass ? 0.4 : 0.62) : settings.surface === 'tinted' ? 0.25 : 0) : 0;
  const bordered = !notch && (!visible || (!glass && settings.surface !== 'black'));

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 flex justify-center">
      <motion.div
        className="relative"
        style={{ filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.38)) drop-shadow(0 2px 5px rgba(0,0,0,0.25))' }}
        initial={false}
        animate={{
          marginTop: visible ? (notch ? 0 : ISLAND_TOP) : indicator.top,
          // Fullscreen games and videos: step aside completely, indicator included.
          opacity: fullscreen ? 0 : 1,
          y: fullscreen ? -40 : 0,
        }}
        transition={spring}
      >
        <motion.div
          ref={pillRef}
          role="region"
          aria-label="Dynamic Island"
          inert={fullscreen}
          className={`relative overflow-hidden ${fullscreen ? '' : 'pointer-events-auto'} ${
            bordered ? `border ${visible ? 'border-white/12' : 'border-white/25'}` : ''
          }`}
          style={
            {
              '--accent': accent,
              width: notch ? outerWidth : evenW,
              height: wholeH,
              borderRadius: notch ? 0 : r,
              clipPath: clip,
              background: visible ? SURFACE[settings.surface] : '#17171b',
            } as unknown as CSSProperties
          }
          onClick={() => mode !== 'expanded' && setPinned(true)}
          {...domHandlers}
        >
          {glass && <LiquidGlass active={!fullscreen} rimPath={notch ? outline : undefined} tint={mode === 'expanded' ? 0.38 : 0.3} />}

          {/* Artwork wash behind the player. */}
          <motion.div
            aria-hidden
            className="pointer-events-none absolute -inset-12 bg-cover bg-center blur-[38px] saturate-[1.6]"
            style={{ backgroundImage: artUrl ? `url("${artUrl}")` : undefined }}
            initial={false}
            animate={{ opacity: glow }}
            transition={{ duration: 0.5 }}
          />
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-black/35 to-black/70"
            initial={false}
            animate={{ opacity: glow ? 1 : 0 }}
            transition={{ duration: 0.5 }}
          />

          {/* Content area excludes the notch shoulders. */}
          <motion.div className="absolute inset-y-0" style={{ left: inset, right: inset }}>
            <AnimatePresence initial={false}>
              {!visible && <IndicatorDots key="dots" live={!!media?.isPlaying} onReveal={() => { poke(); setPinned(true); }} />}
              {visible && mode === 'idle' && <IdleView key="idle" now={now} media={media} artUrl={artUrl} status={status} />}
              {visible && mode === 'banner' && banner && <BannerView key={`banner-${banner.notice.id}`} notice={banner.notice} more={banner.more} />}
              {visible && mode === 'compact' &&
                (toast ? (
                  <ToastView key={`toast-${toast.id}`} toast={toast} />
                ) : activeAgent ? (
                  <AgentCompactView key={`agent-${activeAgent.id}`} session={activeAgent} />
                ) : media ? (
                  <CompactView key="compact" media={media} artUrl={artUrl} />
                ) : null)}
              {visible && mode === 'expanded' && (
                <ExpandedView key="expanded" tab={tab} onTab={setTab} media={media} artUrl={artUrl} status={status} now={now} onPatch={patch} />
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      </motion.div>
    </div>
  );
}

/**
 * Pops new notifications up as a banner. Several arriving together stack: the newest shows,
 * with "+N" for the others, and the banner stays up a little longer.
 */
function useBanner(): { notice: Notice; more: number } | null {
  const notices = useNotices();
  const seen = useRef<Set<string> | null>(null);
  const [banner, setBanner] = useState<{ notice: Notice; more: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(notices.map((n) => n.id)); // don't replay history on start-up
      return;
    }
    const fresh = notices.filter((n) => !seen.current!.has(n.id) && !n.read && Date.now() - n.time < 15_000);
    notices.forEach((n) => seen.current!.add(n.id));
    if (!fresh.length) return;
    setBanner((b) => ({ notice: fresh[0], more: (b ? b.more + 1 : 0) + fresh.length - 1 }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setBanner(null), BANNER_MS);
  }, [notices]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  return banner;
}

/**
 * Feeds the notification list: Windows notifications, coding agents finishing or asking for
 * input, reminders coming due, charger changes and (optionally) track changes.
 */
function useNoticeSources(trackKey: string, title: string | undefined, artist: string | undefined, toast: Toast | null) {
  const { notify } = useSettings();

  // Windows notifications: the last day as history (already read), then each new one.
  useEffect(() => {
    if (!notify.windows) return;
    void native.windowsNotifications().then((list) => {
      for (const t of list) {
        pushNotice('app', t.title, t.body, { id: `win-${t.id}`, time: t.time, app: t.app, aumid: t.aumid, read: true });
      }
    });
    return native.onWinToast((t) => pushNotice('app', t.title, t.body, { id: `win-${t.id}`, time: Date.now(), app: t.app, aumid: t.aumid }));
  }, [notify.windows]);

  // Coding agents: finished, or waiting for you.
  useEffect(
    () =>
      native.onAgentAlert((a) => {
        const done = a.kind === 'done';
        if (done ? !notify.agentDone : !notify.agentInput) return;
        pushNotice('agent', done ? `${a.project}: done` : `${a.project}: needs your input`, a.message, {
          app: agentName(a.agent),
          tone: done ? 'done' : 'attention',
        });
      }),
    [notify.agentDone, notify.agentInput],
  );

  // Reminders (checked every 10 s, only from the island so each fires once).
  useEffect(() => {
    const check = () => {
      const now = Date.now();
      for (const r of getReminders()) {
        if (!r.done && !r.notified && r.due !== null && r.due <= now) {
          markNotified(r.id);
          if (notify.reminders) pushNotice('reminder', r.text, 'Reminder');
        }
      }
    };
    check();
    const id = window.setInterval(check, 10_000);
    return () => window.clearInterval(id);
  }, [notify.reminders]);

  // Charger plugged / unplugged.
  const lastToast = useRef<number | null>(null);
  useEffect(() => {
    if (!toast || toast.kind !== 'power' || toast.id === lastToast.current) return;
    lastToast.current = toast.id;
    if (notify.power) pushNotice('power', toast.pluggedIn ? 'Charging' : 'On battery', `${toast.percent}%`);
  }, [toast, notify.power]);

  // Track changes (off by default; the compact view already shows them).
  const lastTrack = useRef<string | null>(null);
  useEffect(() => {
    if (!trackKey) return;
    if (lastTrack.current !== null && lastTrack.current !== trackKey && notify.media) {
      pushNotice('media', title ?? 'Now playing', artist ?? '');
    }
    lastTrack.current = trackKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey]);
}

/** Three dots centred in the hidden indicator; tinted with the artwork colour while music plays. */
function IndicatorDots({ live, onReveal }: { live: boolean; onReveal: () => void }) {
  return (
    <motion.button
      type="button"
      aria-label="Reveal island"
      title="Reveal island"
      className="absolute inset-0 flex cursor-pointer items-center justify-center gap-1 bg-[#17171b] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-300"
      onClick={onReveal}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { delay: 0.15, duration: 0.2 } }}
      exit={{ opacity: 0, transition: { duration: 0.08 } }}
    >
      {[0, 1, 2].map((i) => (
        <span key={i} className={`size-1 rounded-full ${live ? 'bg-(--accent) shadow-[0_0_6px_var(--accent)]' : 'bg-white/85'}`} />
      ))}
    </motion.button>
  );
}

function previewToast(kind: string | null, status: ReturnType<typeof useSystem>['status']): Toast | null {
  if (kind === 'volume') return { id: -1, kind: 'volume', volume: status?.volume ?? 64, muted: false };
  if (kind === 'power') return { id: -2, kind: 'power', percent: status?.battery?.percent ?? 82, charging: true, pluggedIn: true };
  return null;
}
