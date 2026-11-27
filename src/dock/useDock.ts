import { useEffect, useState } from 'react';
import { native, type DockApp, type DockPin, type LauncherApp } from '../lib/native';
import { updateDockSettings, useDockSettings } from '../lib/dockSettings';
import { hasLegacyPackagePin, migratePackagePins } from './pinIdentity';

const NO_PINS: DockPin[] = [];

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
export function usePins(apps: DockApp[]): DockPin[] {
  const { pins } = useDockSettings();
  const [launchers, setLaunchers] = useState<LauncherApp[] | null>(null);
  const needsMigration = pins !== null && hasLegacyPackagePin(pins);
  useEffect(() => {
    if (pins !== null) return;
    let current = true;
    void native.dockPins().then((p) => {
      if (current) updateDockSettings({ pins: p });
    });
    return () => { current = false; };
  }, [pins]);
  useEffect(() => {
    if (!needsMigration || launchers !== null) return;
    let current = true;
    void native.launcherApps().then((items) => {
      if (current) setLaunchers(items);
    });
    return () => { current = false; };
  }, [needsMigration, launchers]);
  useEffect(() => {
    if (!pins || !launchers) return;
    const migrated = migratePackagePins(pins, launchers, apps);
    if (migrated !== pins) updateDockSettings({ pins: migrated });
  }, [pins, launchers, apps]);
  return pins ?? NO_PINS;
}

export function resetPinsFromTaskbar() {
  void native.dockPins().then((p) => updateDockSettings({ pins: p }));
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
