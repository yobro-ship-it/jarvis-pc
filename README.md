# Jarvis for Windows

Hold a key, talk, let go. A glass pill appears at the bottom of the screen.

- **Hold Right Ctrl**: talk to Jarvis. He can open apps, search, type, press shortcuts, change the volume, control media and windows, click, work with files, set timers, and answer questions. Answers are spoken.
- **Hold Right Shift**: dictation. What you say is typed where your cursor is.
- **Say "Jarvis"** (optional, off by default): hands-free.

Both keys can be changed in the settings window (tray icon, then Settings).

## Setup
1. Install `Jarvis-Setup-x.y.z.exe` (or run the portable `.exe`).
2. Get a free key at https://console.groq.com/keys and paste it in the Jarvis settings window.
3. Hold Right Ctrl and say something like "open Notepad".

Windows may show a "protected your PC" screen because the app is not code-signed: choose **More info, Run anyway**.

## Build
Pushes to `main` build the installer on GitHub Actions and attach it to a release. Locally: `npm install`, `npm start`, `npm run dist`.
