# FocusForge

**Cognitive load and deep-work optimizer** — a client-side web app that visualizes a live “mental bandwidth” score, runs Pomodoro-style focus sessions with ambient audio, and turns your local activity into analytics and weekly insights. There is **no server**: everything runs in the browser and persists in **localStorage** with an **IndexedDB** mirror (via `idb-keyval`) for larger quota and durability; data is dual-written and migrated on first load.

---

## What it does

FocusForge is a **single-page dashboard** for people who want structure around deep work without signing up for another SaaS or sending data to the cloud.

| Area | Purpose |
|------|---------|
| **Dashboard** | Live bandwidth gauge, ultradian-style timeline hints, active task summary, today’s stats, and a 30-minute bandwidth sparkline. |
| **Focus** | Timer with focus/break phases, adaptive suggested session length from bandwidth, and optional focus audio (brown noise, binaural-style tones, rain) via the **Web Audio API**. |
| **Tasks** | Tasks grouped by cognitive weight (peak / mid / recovery), with types (e.g. analytical, creative). Add, complete, or delete tasks; data persists locally. |
| **Analytics** | Charts (Chart.js): bandwidth trend, radar-style profile, sessions by day, task-type mix, peak-hour histogram, and a 7-day heatmap fed by bandwidth snapshots. |
| **Weekly report** | Roll-up of sessions, focus time, tasks done, and generated insights; **export as PDF** or plain text; **JSON backup import/export** for all `ff_*` data. |

The **bandwidth score** is not random: it is driven by a **behavioral model** (typing cadence, idle time, tab visibility / context switches, and mouse movement patterns) blended into a stable 20–98 score used across the UI and stored snapshots.

The **dashboard timeline** blends a fixed ultradian-style pattern with **energy check-ins** (last ~21 days): hours where you log higher energy are nudged toward “peak” slots vs recovery, relative to your own median.

---

## What this build is for

This repository is set up as a **production-ready static site** you can ship to **Vercel** (or any static host):

- **`npm run build`** emits a **`dist/`** folder: HTML, hashed JS/CSS, service worker, web app manifest, and PWA icons.
- **`vercel.json`** maps unknown routes to `index.html` so the SPA behaves correctly when deployed.
- **vite-plugin-pwa** generates a **service worker** with precaching for offline use and runtime caching rules (e.g. **NetworkFirst** for Google Fonts, **CacheFirst** for other app shell assets).

**No backend, no API keys, no database** — the “build” is purely static assets plus a service worker. Ideal for low-cost hosting, privacy, and offline-capable installable PWA use.

---

## Tech stack

| Piece | Role |
|-------|------|
| [Vite](https://vitejs.dev/) | Dev server and bundler for vanilla JS + CSS. |
| [Chart.js](https://www.chartjs.org/) | Analytics and report charts (npm package, no CDN). |
| [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) | `generateSW`, Workbox, `manifest.webmanifest`, installable PWA. |
| [idb-keyval](https://github.com/jakearchibald/idb-keyval) | IndexedDB key/value mirror alongside localStorage. |
| [jsPDF](https://github.com/parallax/jsPDF) | Weekly report PDF export (loaded on demand). |
| **localStorage + IndexedDB** | Structured app data (tasks, sessions, check-ins, daily aggregates, bandwidth snapshots). |
| **Web Audio API** | Procedural focus audio in the Focus session. |

Styling uses custom CSS (no Tailwind or UI framework). Typography is loaded via **Google Fonts** (`@import` in CSS).

---

## Privacy and data

- Data stays **on the device** in **localStorage** and **IndexedDB** (with guarded read/write and fallbacks if storage is unavailable or full).
- Use **Report → Export JSON backup** / **Import backup** to move data between browsers or keep a file backup.
- There are **no third-party analytics or paid APIs** in the default build.

## License

Released under the [MIT License](LICENSE).

---

## Local development

**Requirements:** Node.js 18+ (recommended) and npm.

```bash
npm install
npm run dev
```

Open the URL Vite prints (typically `http://localhost:5173`).

| Script | Command |
|--------|---------|
| Development | `npm run dev` |
| Production build | `npm run build` |
| Preview production build | `npm run preview` |
| Unit tests (Vitest) | `npm run test` |

Output of the build is in **`dist/`**. CI runs **test** + **build** on push/PR (see `.github/workflows/ci.yml`).

---

## Deployment (Vercel)

1. Connect the repository to [Vercel](https://vercel.com/) or deploy the project folder with the Vercel CLI.
2. Use defaults:
   - **Build command:** `npm run build`
   - **Output directory:** `dist`
3. The included **`vercel.json`** rewrite rule sends unmatched routes to `index.html` for the SPA.

After deploy, install the PWA from the browser (where supported) for a standalone, offline-friendly experience.

---

## Project structure (overview)

```
FocusForge/
├── index.html          # App shell
├── vite.config.js      # Vite + PWA + Workbox
├── vercel.json         # SPA rewrites for Vercel
├── public/
│   ├── manifest.json   # Static web app manifest (icons, theme)
│   ├── pwa-192.png
│   └── pwa-512.png
└── src/
    ├── main.js         # Entry
    ├── app.js          # UI, timer, charts, orchestration
    ├── storage.js      # localStorage + IndexedDB (idb-keyval), backup API
    ├── rhythm.js       # Timeline calibration from energy check-ins
    ├── signals.js      # Behavioral signals + computeBandwidth
    ├── *.test.js       # Vitest unit tests
    └── style.css       # Global styles + font imports
```

---

## Local data keys (localStorage + IndexedDB)

The same keys are stored in **both** stores (dual-write). Keys:

| Key | Contents |
|-----|----------|
| `ff_tasks` | Task list (id, name, type, weight, done, timestamps). |
| `ff_sessions` | Completed focus sessions (duration, bandwidth average, task, phase, timestamp). |
| `ff_checkins` | Energy check-ins (level, timestamp) for rhythm calibration. |
| `ff_daily_stats` | Per-day aggregates (sessions, focus minutes, tasks done, avg bandwidth). |
| `ff_bw_snapshots` | Periodic bandwidth samples for heatmaps and trends (older entries pruned). |

---

## Browser support

Use a **modern evergreen browser** (Chrome, Edge, Firefox, Safari) with **JavaScript enabled**, **localStorage**, and **service workers** for full PWA behavior. Web Audio requires a user gesture for playback on some browsers until the audio context is resumed.

---

---

**FocusForge** — *Measure rhythm, protect deep work, keep your data on your machine.*
