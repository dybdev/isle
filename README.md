# Isle

A Dynamic Island, dock and taskbar for Windows 11, built with Tauri 2, Rust, React, Motion and Tailwind.

## What it does

**Island** (top of the screen, island or notch style)
- Now playing from any app: artwork, a song-shaped progress bar, controls and volume.
- Tabs: Widgets (clock, world clock, to-do, weather, battery), Launcher (every installed app, with search), Notifications, Controls (volume, microphone, dark mode, screenshot, lock, Bluetooth), Agents and Reminders.
- Windows notifications pop up as banners and stack by app in the Notifications tab.
- Claude Code: live status and to-do progress while it works, a banner when it finishes or needs you, and token usage for the current 5-hour window and the week.
- Auto-hides to a thin tab; touch the top edge of the screen to bring it back.

**Dock** (bottom of the screen)
- macOS-style dock with magnification, running indicators, your Windows taskbar pins, Start and Recycle Bin.
- Can replace the Windows taskbar (restored when Isle quits, or on the next launch after a crash).
- Tray icons of background apps behind a chevron, plus network, volume, battery and calendar panels.

**Look**
- Liquid glass (live blur and refraction of what's behind), or black, graphite or tinted surfaces.
- Solar icons and Plus Jakarta Sans.
- A settings window for everything above.

## Things to know

- **Liquid glass** captures the screen behind the island and dock, so while it's on they are excluded from screenshots, recordings and screen sharing (still visible on your monitor).
- **Windows notifications** are read from Windows' local notification database (read-only; nothing leaves the PC), because Windows only offers its notification API to packaged Store apps.
- **Claude Code** is connected from Settings → AI agents, which adds hooks to `~/.claude/settings.json` (with a backup). The hooks post to `127.0.0.1` behind a random token.
- **Replacing the taskbar** hides the Windows taskbar and sets it to auto-hide while Isle runs; the original state is saved and restored.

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
