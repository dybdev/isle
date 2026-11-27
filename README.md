# Isle

A Dynamic Island, dock and taskbar for Windows 11, built with Tauri 2, Rust, React, Motion and Tailwind.

## What it does

**Island** (top of the screen, island or notch style)
- Now playing from any app: artwork, a song-shaped progress bar, controls and volume.
- Tabs: Widgets (clock, world clock, to-do, weather, battery), Launcher (every installed app, with search), Notifications, Controls (volume, microphone, dark mode, screenshot, lock, Bluetooth), Agents and Reminders.
- Windows notifications pop up as banners and stack by app in the Notifications tab.
- Claude Code: live status and to-do progress while it works, a banner when it finishes or needs you, and token usage for the current 5-hour window and the week.
- Optional auto-hide. Touch the top center edge to bring it back.

**Dock** (bottom of the screen)
- macOS-style dock with magnification, running indicators, your Windows taskbar pins, Start and Recycle Bin.
- Can replace the Windows taskbar when enabled. The Dock groups system controls next to the clock and puts extra apps under More when space is limited.
- Tray icons of background apps behind a chevron, plus network, volume, battery and calendar panels.

**Look**
- Liquid glass (live blur and refraction of what's behind), or black, graphite or tinted surfaces.
- Solar icons and Plus Jakarta Sans.
- A settings window for everything above.

## Things to know

- **Show Isle** with `Ctrl+Alt+I` or the Isle tray menu. Open **Settings → Visibility** to reveal either overlay, choose when it stays visible, or check whether it appears in recordings.
- **Liquid glass** captures the screen behind the island and dock, so while it's on they are excluded from screenshots, recordings and screen sharing (still visible on your monitor).
- **Windows notifications** are read from Windows' local notification database (read-only; nothing leaves the PC), because Windows only offers its notification API to packaged Store apps.
- **Claude Code** is connected from Settings → AI agents, which adds hooks to `~/.claude/settings.json` (with a backup). The hooks post to `127.0.0.1` behind a random token.
- **Replacing the taskbar** preserves the previous Windows taskbar state. Use **Restore taskbar** in **Settings → Dock & taskbar** or **Restore Windows taskbar** in the Isle tray menu to give it back immediately. Isle also restores it on exit or recovers it on the next launch after a crash.

## Develop

Requirements: Rust (stable, MSVC), Node 20+, pnpm, WebView2 (included in Windows 11).

```powershell
pnpm install
pnpm tauri dev
```

The UI also runs in a normal browser with mock data (`pnpm dev`, then open `http://localhost:1420`, `/dock.html` or `/settings.html`). Preview flags: `?mode=expanded&tab=widgets`, `?style=notch`, `?surface=glass`, `?toast=volume`, `?media=none`.

If the project sits in a very deep folder, Rust's build can hit Windows' 260-character path limit. Point the build output somewhere short in `src-tauri/.cargo/config.toml` (not committed):

```toml
[build]
target-dir = "C:/isle-target"
```

## Build the installer

```powershell
pnpm tauri build
```

The NSIS installer is written to `<target-dir>/release/bundle/nsis/`.
