import { useEffect, useState } from 'react';
import { native, type DockApp, type DockPin } from '../lib/native';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';

/** Running apps, live from the backend poller. */
export function useDockApps(): DockApp[] {
  const [apps, setApps] = useState<DockApp[]>([]);
  useEffect(() => {
    let got = false;
    const off = native.onDockApps((a) => {
      got = true;
      setApps(a);
    });
    native.dockApps().then((a) => {
      if (!got) setApps(a);
    });
    return off;
  }, []);
  return apps;
}

/** Pinned apps. On first run they are copied from the user's Windows taskbar pins. */
export function usePins(): DockPin[] {
  const { pins } = useDockSettings();
  useEffect(() => {
    if (pins === null) void native.dockPins().then((p) => updateDockSettings({ pins: p }));
  }, [pins]);
  return pins ?? [];
}

export function resetPinsFromTaskbar() {
  void native.dockPins().then((p) => updateDockSettings({ pins: p }));
}

export function matchesPin(pin: DockPin, app: DockApp): boolean {
  if (pin.id === app.id) return true;
  if (pin.exe && pin.exe === app.exe) return true;
  return !!pin.aumid && !!app.aumid && pin.aumid.toLowerCase() === app.aumid.toLowerCase();
}

export function pinFromApp(app: DockApp): DockPin {
  return { id: app.id, name: app.name, exe: app.exe, aumid: app.aumid, icon: app.icon, launch: app.launch };
}

const iconCache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

/** Icon data URL for a source, fetched once per source for the life of the page. */
export function useIcon(source: string | null): string | null {
  const [url, setUrl] = useState<string | null>(() => (source ? (iconCache.get(source) ?? null) : null));
  useEffect(() => {
    if (!source) return;
    if (iconCache.has(source)) {
      setUrl(iconCache.get(source) ?? null);
      return;
    }
    let live = true;
    let p = pending.get(source);
    if (!p) {
      p = native.dockIcon(source);
      pending.set(source, p);
    }
    p.then((u) => {
      iconCache.set(source, u);
      pending.delete(source);
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [source]);
  return url;
}
