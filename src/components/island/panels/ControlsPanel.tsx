import {
  BluetoothIcon, CameraIcon, LockIcon, MicrophoneIcon, MicrophoneOffIcon, MonitorIcon, MoonIcon, SunIcon,
  VolumeCrossIcon, VolumeLoudIcon, VolumeSmallIcon,
} from '@solar-icons/react/linear';
import { useEffect, useState, type ReactNode } from 'react';
import { native, type SystemStatus } from '../../../lib/native';
import { useVolumeSlider } from '../../../hooks/useVolumeSlider';
import { Slider } from '../Slider';
import { Tile } from './common';

/** Quick controls: volume, microphone, light/dark, show desktop, screenshot, lock, Bluetooth. */
export function ControlsPanel({ status }: { status: SystemStatus | null }) {
  const volume = useVolumeSlider(status);
  const [mic, setMic] = useState<boolean | null>(null);
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    void native.micMuted().then(setMic);
    void native.darkMode().then(setDark);
  }, []);

  const VolumeIcon = volume.shown === 0 ? VolumeCrossIcon : volume.shown < 50 ? VolumeSmallIcon : VolumeLoudIcon;

  return (
    <div className="grid h-full grid-cols-4 grid-rows-2 gap-2.5 px-4 pt-0.5 pb-3.5">
      <Tile className="col-span-2 flex flex-col justify-between p-3.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => void native.toggleMute()}
            title={volume.muted ? 'Unmute' : 'Mute'}
            className="flex items-center gap-2 rounded-[10px] text-[13.5px] font-semibold"
          >
            <VolumeIcon size={19} />
            Sound
          </button>
          <span className="text-[13px] font-semibold tabular-nums text-white/60">{volume.muted ? 'Muted' : `${volume.shown}%`}</span>
        </div>
        <Slider label="Volume" thumb={[24, 16]} track={7} {...volume.bind} />
      </Tile>

      <Control
        label={mic === null ? 'No microphone' : mic ? 'Mic muted' : 'Microphone'}
        icon={mic ? <MicrophoneOffIcon size={20} /> : <MicrophoneIcon size={20} />}
        active={mic === true}
        disabled={mic === null}
        onClick={() => void native.toggleMic().then(setMic)}
      />
      <Control
        label={dark ? 'Dark mode' : 'Light mode'}
        icon={dark ? <MoonIcon size={20} /> : <SunIcon size={20} />}
        active={!!dark}
        onClick={() => {
          const next = !dark;
          setDark(next);
          void native.setDarkMode(next);
        }}
      />
      <Control label="Show desktop" icon={<MonitorIcon size={20} />} onClick={() => void native.systemAction('show_desktop')} />
      <Control label="Screenshot" icon={<CameraIcon size={20} />} onClick={() => void native.systemAction('screenshot')} />
      <Control label="Lock" icon={<LockIcon size={20} />} onClick={() => void native.systemAction('lock')} />
      <Control label="Bluetooth" icon={<BluetoothIcon size={20} />} onClick={() => void native.dockLaunch('ms-settings:bluetooth')} />
    </div>
  );
}

function Control({ label, icon, active, disabled, onClick }: { label: string; icon: ReactNode; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Tile active={active} onClick={disabled ? undefined : onClick} className={`flex flex-col justify-between p-3 ${disabled ? 'opacity-45' : ''}`}>
      <span className={`grid size-8 place-items-center rounded-[10px] ${active ? 'bg-black/10' : 'bg-white/[0.08]'}`}>{icon}</span>
      <span className="truncate text-[12.5px] font-semibold">{label}</span>
    </Tile>
  );
}
