# n-gon (Modern UI + Hand-Inked Level Renderers)

A 2D physics rogue-lite platformer shooter based on [landgreen/n-gon](https://landgreen.github.io/n-gon/), upgraded with a modern interface (`modern.css`), offscreen-cached hand-inked parallax level renderers (`gravitron`, `satellite`, `flocculation`, `sewers`, `corridor`, `skyscrapers`, `rooftops`), Terraria-style 4-block interior depth fog, redesigned portal warp animations, and optional local/LAN multiplayer.

---

## Quick Start (After Extracting the ZIP)

### Option 1 — Instant 1-Click Launch (Recommended)
- **Windows:** Double-click **`play.bat`**
- **macOS / Linux:** Double-click or run **`./play.sh`** in Terminal (`chmod +x play.sh` if needed)

The launcher automatically:
1. Starts the full Node.js server (`http://localhost:3000`) with singleplayer + WebSocket/LAN multiplayer (and runs `npm install` automatically on first launch).
2. Falls back to Python's built-in local web server if Node.js is not installed.
3. Opens `index.html` directly in your browser if neither Node.js nor Python is installed.

### Option 2 — Offline Singleplayer (Zero Install)
Just double-click **`index.html`** to open it in any modern browser (Chrome, Edge, Firefox, Safari). All game scripts, libraries, stylesheets, and thumbnails use relative paths and work locally without a server.

### Option 3 — Manual Node.js Commands (Full Server & LAN Multiplayer)
Requires [Node.js 18+](https://nodejs.org/).

```bash
npm install
npm run dev
```

Then open **`http://localhost:3000`** (the terminal also prints your local network IP so friends on the same Wi-Fi can join).

To build a standalone production bundle into `dist/`:

```bash
npm run build
NODE_ENV=production npm start
```

*(Note: `npm run start` uses `node server.ts`, which requires Node.js 22.6+ or `npm run play` via `tsx`.)*

---

## Project Structure

```text
.
├── index.html                 # Main game entry point (100% relative paths)
├── style.css                  # Base n-gon styles
├── modern.css                 # Modern UI theme (toggle "classic look" in Settings)
├── favicon.ico                # App icon
├── play.bat                   # Windows 1-click launcher
├── play.sh                    # macOS / Linux 1-click launcher
├── server.ts                  # Express + WebSocket server (multiplayer & static hosting)
├── vite.config.ts             # Production build & asset copy config
├── package.json               # Scripts & dependencies
├── js/                        # Core game engine & custom hand-inked level renderers
│   ├── gravitron-renderer.js
│   ├── satellite-renderer.js
│   ├── flocculation-renderer.js
│   ├── sewers-renderer.js
│   ├── corridor-renderer.js
│   ├── skyscrapers-renderer.js
│   └── ...
├── lib/                       # Bundled Matter.js & helper libraries
├── img/                       # Level thumbnails & UI sprites
└── rust-physics/              # Optional experimental Rust/WASM physics source
```

### Optional Cleanup After Extracting
If you want a smaller folder on your device, these files are **not** needed to play:
- `NGON.zip` — original backup archive (~25 MB)
- `public/assets/aistudio/` — reference images uploaded during development (~18 MB; excluded automatically from `dist/` builds)
- `benchmarks/`, `tests/`, `rust-physics/` — optional developer benchmarks & WASM source

---

## Tips
- **Classic UI:** Open **Settings** and toggle **classic look** (saved in `localStorage`).
- **Level Console:** Press **`P`** to pause, open **`> console`**, and switch directly to any level.
