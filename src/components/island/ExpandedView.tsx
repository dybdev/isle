import { AnimatePresence, motion } from 'motion/react';
import {
  BellIcon, ChecklistMinimalisticIcon, MenuDotsSquareIcon, MusicNoteIcon, PaletteIcon, SettingsIcon, StarsIcon,
  Tuning2Icon, WidgetIcon,
} from '@solar-icons/react/linear';
import type { ComponentType } from 'react';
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

function TabBar({ tab, onTab }: { tab: PanelId; onTab: (id: PanelId) => void }) {
  const { panels } = useSettings();
  const unread = useNotices().some((n) => !n.read);
  return (
    <div className="relative flex h-[42px] shrink-0 items-center justify-center pt-1.5">
      <div className="flex items-center gap-0.5">
        {panels.map((id) => {
          const { label, Icon } = PANEL_META[id];
          const active = id === tab;
          return (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => onTab(id)}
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
        <span aria-hidden className="mx-1.5 h-4 w-px bg-white/15" />
        <button
          type="button"
          aria-label="Settings"
          title="Settings"
          onClick={() => void native.openSettings()}
          className="grid h-[30px] w-[34px] place-items-center rounded-[10px] text-white/50 transition-colors hover:bg-white/[0.08] hover:text-white/90"
        >
          <SettingsIcon size={18} />
        </button>
      </div>
      <button
        type="button"
        aria-label="Appearance"
        title="Appearance"
        onClick={() => void native.openSettings('appearance')}
        className="absolute top-2 right-4 grid size-[34px] place-items-center rounded-[11px] bg-white/[0.1] text-white/80 transition-colors hover:bg-white/[0.18] hover:text-white"
      >
        <PaletteIcon size={18} />
      </button>
    </div>
  );
}
