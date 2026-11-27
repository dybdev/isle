import { AnimatePresence, motion } from 'motion/react';
import {
  BellIcon, ChecklistMinimalisticIcon, MenuDotsSquareIcon, MusicNoteIcon, PaletteIcon, SettingsIcon, StarsIcon,
  Tuning2Icon, WidgetIcon,
} from '@solar-icons/react/linear';
import { useEffect, useId, useRef, useState, type ComponentType } from 'react';
import { native, type MediaInfo, type SystemStatus } from '../../lib/native';
import { useSettings, type PanelId } from '../../lib/settings';
import { useNotices } from '../../lib/notices';
import { View } from './shared';
import { MusicPanel } from './panels/MusicPanel';
import { WidgetsPanel } from './panels/WidgetsPanel';
import { LauncherPanel } from './panels/LauncherPanel';
import { NotificationsPanel } from './panels/NotificationsPanel';
import { ControlsPanel } from './panels/ControlsPanel';
import { AgentsPanel } from './panels/AgentsPanel';
import { RemindersPanel } from './panels/RemindersPanel';

export const PANEL_META: Record<PanelId, { label: string; Icon: ComponentType<{ size?: number }> }> = {
  music: { label: 'Now playing', Icon: MusicNoteIcon },
  widgets: { label: 'Widgets', Icon: WidgetIcon },
  launcher: { label: 'Launcher', Icon: MenuDotsSquareIcon },
  notifications: { label: 'Notifications', Icon: BellIcon },
  controls: { label: 'Controls', Icon: Tuning2Icon },
  agents: { label: 'Agents', Icon: StarsIcon },
  reminders: { label: 'Reminders', Icon: ChecklistMinimalisticIcon },
};

interface Props {
  tab: PanelId;
  onTab: (id: PanelId) => void;
  media: MediaInfo | null;
  artUrl: string | null;
  status: SystemStatus | null;
  now: Date;
  onPatch: (p: Partial<MediaInfo>) => void;
}

/** The open island: a row of tabs and the selected panel. */
export function ExpandedView({ tab, onTab, media, artUrl, status, now, onPatch }: Props) {
  return (
    <View mode="expanded">
      <div className="flex h-full flex-col">
        <TabBar tab={tab} onTab={onTab} />
        <div className="relative min-h-0 flex-1">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={tab}
              className="absolute inset-0"
              initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -6, filter: 'blur(4px)', transition: { duration: 0.12 } }}
              transition={{ duration: 0.22, ease: [0.25, 0.8, 0.25, 1] }}
            >
              {tab === 'music' && <MusicPanel media={media} artUrl={artUrl} status={status} onPatch={onPatch} />}
              {tab === 'widgets' && <WidgetsPanel now={now} status={status} onTab={onTab} />}
              {tab === 'launcher' && <LauncherPanel />}
              {tab === 'notifications' && <NotificationsPanel now={now} />}
              {tab === 'controls' && <ControlsPanel status={status} />}
              {tab === 'agents' && <AgentsPanel now={now} />}
              {tab === 'reminders' && <RemindersPanel now={now} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </View>
  );
}

const DIRECT_PANELS: PanelId[] = ['music', 'launcher', 'notifications', 'controls'];

export function splitPanels(panels: PanelId[]) {
  const frequent = panels.filter((id) => DIRECT_PANELS.includes(id));
  const other = panels.filter((id) => !DIRECT_PANELS.includes(id));
  const direct = [...frequent, ...other].slice(0, DIRECT_PANELS.length);
  return { direct, more: panels.filter((id) => !direct.includes(id)) };
}

function TabBar({ tab, onTab }: { tab: PanelId; onTab: (id: PanelId) => void }) {
  const { panels } = useSettings();
  const { direct, more } = splitPanels(panels);
  const unread = useNotices().some((n) => !n.read);
  const [moreOpen, setMoreOpen] = useState(false);
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setMoreOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [moreOpen]);

  const select = (id: PanelId) => {
    if (moreOpen) moreButton.current?.focus();
    setMoreOpen(false);
    onTab(id);
  };

  return (
    <div className="island-tab-bar relative z-10 grid h-[42px] shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4 pt-1.5">
      <span className="truncate pl-1 text-[12px] font-semibold text-white" aria-live="polite">{PANEL_META[tab]?.label}</span>
      <div className="flex items-center gap-1" role="group" aria-label="Island panels">
        {direct.map((id) => {
          const { label, Icon } = PANEL_META[id];
          const active = id === tab;
          return (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => {
                setMoreOpen(false);
                onTab(id);
              }}
              className={`relative grid h-[30px] w-[34px] place-items-center rounded-[10px] transition-colors ${
                active ? 'text-white' : 'text-white/50 hover:bg-white/[0.08] hover:text-white/90'
              }`}
            >
              <Icon size={18} />
              {active && <motion.span layoutId="tab-dot" className="absolute -bottom-[3px] size-[4px] rounded-full bg-white" transition={{ type: 'spring', stiffness: 500, damping: 34 }} />}
              {id === 'notifications' && unread && !active && <span className="absolute top-1 right-1.5 size-1.5 rounded-full bg-(--accent)" />}
            </button>
          );
        })}
        {more.length > 0 && (
          <div ref={menu} className="relative" onBlur={(event) => {
            if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setMoreOpen(false);
          }} onKeyDown={(event) => {
            if (event.key !== 'Escape' || !moreOpen) return;
            event.stopPropagation();
            setMoreOpen(false);
            moreButton.current?.focus();
          }}>
            <button ref={moreButton} type="button" aria-expanded={moreOpen} aria-controls={moreOpen ? menuId : undefined}
              className={`h-[30px] rounded-[10px] px-2.5 text-[12px] font-semibold transition-colors hover:bg-white/[0.12] hover:text-white ${moreOpen || more.includes(tab) ? 'bg-white/[0.08] text-white' : 'text-white/70'}`}
              onClick={() => setMoreOpen((open) => !open)}>
              More
            </button>
            {moreOpen && (
              <div id={menuId} role="group" aria-label="More island panels" className="absolute top-full left-0 mt-1.5 grid min-w-[148px] gap-0.5 rounded-xl border border-white/15 bg-[#202025] p-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.4)]">
                {more.map((id) => {
                  const { label, Icon } = PANEL_META[id];
                  return (
                    <button key={id} type="button" aria-pressed={tab === id} onClick={() => select(id)}
                      className={`flex h-8 items-center gap-2 whitespace-nowrap rounded-lg px-2 text-left text-[12px] font-semibold transition-colors hover:bg-white/12 hover:text-white ${tab === id ? 'bg-white/10 text-white' : 'text-white/75'}`}>
                      <Icon size={15} />
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          aria-label="Settings"
          title="Settings"
          onClick={() => void native.openSettings()}
          className="grid h-[30px] w-[34px] place-items-center rounded-[10px] text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <SettingsIcon size={18} />
        </button>
        <button
          type="button"
          aria-label="Appearance"
          title="Appearance"
          onClick={() => void native.openSettings('appearance')}
          className="grid h-[30px] w-[34px] place-items-center rounded-[10px] bg-white/[0.1] text-white/90 transition-colors hover:bg-white/[0.18] hover:text-white"
        >
          <PaletteIcon size={18} />
        </button>
      </div>
    </div>
  );
}
