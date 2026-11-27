import { MagnifierIcon } from '@solar-icons/react/linear';
import { useEffect, useMemo, useRef, useState } from 'react';
import { native, type LauncherApp } from '../../../lib/native';
import { textFieldProps } from '../../../hooks/useIsland';
import { useIcon } from '../../../dock/useDock';

let cached: LauncherApp[] | null = null;

/** Every installed app with a search box. Enter opens the first match. */
export function LauncherPanel() {
  const [apps, setApps] = useState<LauncherApp[]>(cached ?? []);
  const [query, setQuery] = useState('');
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cached) return;
    void native.launcherApps().then((list) => {
      cached = list;
      setApps(list);
    });
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    const starts = apps.filter((a) => a.name.toLowerCase().startsWith(q));
    const contains = apps.filter((a) => {
      const name = a.name.toLowerCase();
      const packageId = a.target.toLowerCase().match(/^shell:appsfolder\\([^!]+)!/)?.[1] ?? '';
      return !name.startsWith(q) && (name.includes(q) || packageId.includes(q));
    });
    return [...starts, ...contains];
  }, [apps, query]);

  const open = (a: LauncherApp) => {
    void native.dockLaunch(a.target);
    setQuery('');
  };

  return (
    <div className="flex h-full flex-col gap-2 px-4 pt-0.5 pb-3">
      <label className="flex h-9 shrink-0 items-center gap-2 rounded-[12px] bg-white/[0.08] px-3 text-white/55 focus-within:bg-white/[0.12] focus-within:text-white">
        <MagnifierIcon size={16} />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            scroller.current?.scrollTo({ top: 0 });
          }}
          onKeyDownCapture={(e) => {
            if (e.key === 'Enter' && shown[0]) open(shown[0]);
          }}
          placeholder={apps.length ? `Search ${apps.length} apps` : 'Loading apps…'}
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] font-medium text-white outline-none placeholder:text-white/40"
          {...textFieldProps}
        />
      </label>
      <div ref={scroller} className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-8 gap-x-1 gap-y-1">
          {shown.map((a) => (
            <AppTile key={a.target} app={a} root={scroller} onOpen={() => open(a)} />
          ))}
        </div>
        {apps.length > 0 && shown.length === 0 && <div className="pt-6 text-center text-[12.5px] text-white/45">No apps match “{query}”.</div>}
      </div>
    </div>
  );
}

/** Loads its icon only once scrolled into view (there can be hundreds of apps). */
function AppTile({ app, root, onOpen }: { app: LauncherApp; root: React.RefObject<HTMLDivElement | null>; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  const icon = useIcon(seen ? app.target : null);

  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { root: root.current, rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root, seen]);

  return (
    <button
      ref={ref}
      type="button"
      title={app.name}
      onClick={onOpen}
      className="flex flex-col items-center gap-1 rounded-[12px] px-1 py-1.5 transition-colors hover:bg-white/[0.08] active:bg-white/[0.14]"
    >
      <span className="grid size-9 place-items-center">
        {icon ? (
          <img src={icon} alt="" draggable={false} className="size-9 object-contain" />
        ) : (
          <span className="size-8 rounded-[10px] bg-white/[0.08]" />
        )}
      </span>
      <span className="w-full truncate text-center text-[10.5px] font-medium text-white/75">{app.name}</span>
    </button>
  );
}
