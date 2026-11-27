import type { DockApp, DockPin, LauncherApp } from '../lib/native';

const APPS_FOLDER = 'shell:AppsFolder\\';

function windowsPath(path: string): string {
  return path.toLowerCase().replaceAll('/', '\\');
}

function packagedExecutable(path: string) {
  const parts = windowsPath(path).match(/\\windowsapps\\([^\\]+)\\(.+\.exe)$/);
  const identity = parts?.[1].match(/^(.+)_\d+\.\d+\.\d+\.\d+_[^_]+_[^_]*_([^_]+)$/);
  return identity && parts ? { family: `${identity[1]}_${identity[2]}`, relativePath: parts[2] } : null;
}

function legacyPackageTarget(pin: DockPin) {
  // Shortcuts can contain their own arguments. Only replace direct executable launches.
  return windowsPath(pin.exe) === windowsPath(pin.launch) ? packagedExecutable(pin.exe) : null;
}

function launcherId(target: string): string | null {
  if (!target.toLowerCase().startsWith(APPS_FOLDER.toLowerCase())) return null;
  const id = target.slice(APPS_FOLDER.length);
  return id.includes('!') ? id : null;
}

function pinAppId(pin: DockPin): string | null {
  return pin.aumid || launcherId(pin.launch);
}

export function matchesPin(pin: DockPin, app: DockApp): boolean {
  const pinnedId = pinAppId(pin);
  if (pinnedId && app.aumid) return pinnedId.toLowerCase() === app.aumid.toLowerCase();
  if (pin.id === app.id || (pin.exe && windowsPath(pin.exe) === windowsPath(app.exe))) return true;
  const pinnedPath = packagedExecutable(pin.exe);
  const runningPath = packagedExecutable(app.exe);
  return pinnedPath !== null && pinnedPath.family === runningPath?.family && pinnedPath.relativePath === runningPath.relativePath;
}

export function pinFromApp(app: DockApp): DockPin {
  const { id, name, exe, aumid, icon, launch } = app;
  return { id, name, exe: launcherId(launch) ? '' : exe, aumid, icon, launch };
}

export function hasLegacyPackagePin(pins: DockPin[]): boolean {
  return pins.some((pin) => legacyPackageTarget(pin) !== null);
}

/** Upgrade versioned package targets only when a stable app entry can be identified. */
export function migratePackagePins(pins: DockPin[], launchers: LauncherApp[], apps: DockApp[]): DockPin[] {
  const updated: DockPin[] = [];
  const seen = new Set<string>();
  for (const pin of pins) {
    let next = pin;
    const legacy = legacyPackageTarget(pin);
    if (legacy) {
      const candidates = new Set(launchers.flatMap(({ target }) => {
        const id = launcherId(target);
        return id && id.split('!')[0].toLowerCase() === legacy.family ? [id] : [];
      }));
      const liveIds = new Set(apps.flatMap((app) => app.aumid && matchesPin(pin, app) ? [app.aumid] : []));
      const known = pin.aumid || (liveIds.size === 1 ? [...liveIds][0] : undefined);
      const id = known?.split('!')[0].toLowerCase() === legacy.family && known.includes('!')
        ? known
        : !known && candidates.size === 1 ? [...candidates][0] : undefined;
      if (id) {
        const target = `${APPS_FOLDER}${id}`;
        next = { ...pin, id: id.toLowerCase(), exe: '', aumid: id, icon: target, launch: target };
      }
    }
    const identity = launcherId(next.launch)?.toLowerCase();
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    updated.push(next);
  }
  return updated.length === pins.length && updated.every((pin, index) => pin === pins[index]) ? pins : updated;
}
