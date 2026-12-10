# NEON STRIDER — Gesture-Controlled 3D Endless Runner

https://unique-heliotrope-adec1c.netlify.app/

A browser-based 3D endless runner controlled in real time via your webcam using **Three.js**, **MediaPipe Hands**, **WebRTC `getUserMedia`**, and **Web Audio API**.

## Gesture Controls

| Gesture | Action |
| :--- | :--- |
| Move hand **Left** | Switch to Left lane |
| Move hand **Right** | Switch to Right lane (Center holds middle) |
| Raise **Open Palm** upward | **Jump** over low barriers |
| Make a **Closed Fist** | **Slide** under overhead laser gates |
| Hold **Open Palm** steady for **2s** | **Pause** the game |

*Keyboard fallback (`A`/`D` or `Left`/`Right`, `W`/`Up`/`Space`, `S`/`Down`, `P`/`Esc`) is also supported.*

## Deploy to Netlify (Public HTTPS URL)

This project is a zero-build static site configured with `netlify.toml` (`publish = "."` and `Permissions-Policy = "camera=(self)"`) so webcam hand tracking works out of the box over Netlify's automatic HTTPS.

### Option A: Netlify Drag-and-Drop (Fastest, No Git Required)
1. Go to [app.netlify.com](https://app.netlify.com/) and sign in (or create a free account).
2. Click **Add new site** → **Deploy manually**.
3. Drag and drop the entire `gesture-runner` folder into the upload box.
4. Once deployed, open the generated `https://<your-site>.netlify.app` link and allow webcam access to play.

### Option B: GitHub + Netlify (Auto-Deploys on Push)
1. Push the `gesture-runner` folder to a GitHub repository.
2. In Netlify, click **Add new site** → **Import an existing project** → choose GitHub and select your repo.
3. Keep **Build command** blank and **Publish directory** set to `.` (auto-detected from `netlify.toml`), then click **Deploy site**.

## Run Locally

Because ES Modules and WebRTC `getUserMedia` require `http://localhost` or `https://` (not `file://`), start a local static server from this folder:

### Option 1: Built-in Windows PowerShell Server (Zero Dependencies)
```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```
Then open **http://localhost:8080/** in Chrome, Edge, or Firefox.

### Option 2: VS Code Live Server / Node / Python
- **VS Code**: Right-click `index.html` → **Open with Live Server**
- **Node**: `npx serve .`
- **Python**: `python -m http.server 8080`
