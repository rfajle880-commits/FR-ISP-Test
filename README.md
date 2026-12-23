# FR ISP Test

Lightweight, fast, **on-demand** ISP / Router / ONU / Local Line / Bandwidth diagnostic app.

- **Backend:** FastAPI (Python) — only needed for self-hosted endpoints + optional gateway/ISP probes
- **Frontend:** vanilla HTML/CSS/JS (mobile-friendly, no framework, no build step)
- **Android APK:** Capacitor + GitHub Actions
- **Designed for:** Termux on Android (local run), browser, and public GitHub hosting/build

## Key rule: strictly on-demand

- **No auto scan on startup.**
- **No background polling.**
- **No network request on page load** (only local bundled logo/CSS/JS load).
- `Start Test` runs the international speed test, then optional local/BDIX baseline + gateway/ISP probes when configured.
- `Stop` aborts all active requests through `AbortController`.
- Results are labeled as **Measured** or **Inferred/Heuristic** where appropriate.

## Features (single all-in-one page)

### International Speed Test
- **Ping / Jitter / Loss:** sequential small requests with warm-up samples discarded.
- **Download:** 4–6 parallel streams, cache-busted, steady-state average with warm-up excluded, peak + overall reported.
- **Upload:** adaptive calibration + measured upload (raw binary or multipart FormData retry).
- **Bufferbloat:** loaded-latency probes fired while download/upload is saturating the link; idle → loaded delta and grade.
- **Endpoint modes (Settings):**
  - `Auto` — Cloudflare APAC → GitHub Raw fallback (+ optional self-hosted backend)
  - `Cloudflare only` — `speed.cloudflare.com` anycast edge
  - `GitHub Raw fallback` — download-only fallback
  - `Self-hosted FastAPI backend` — `/api/st/ping`, `/api/st/download`, `/api/st/upload`, `/api/st/info`
  - `Custom endpoint URLs` — your own CORS-enabled ping/download/upload URLs
- Live gauge, throughput/chart data, progress phases, and result details.

### Logical Diagnostics (Inferred from Measured data)
1. **Router & Charger Health** — RTT spikes, link drop/reconnect events, browser network hints.
2. **Local Cable & Ping Loss** — local/gateway hop vs upstream loss/jitter when backend is available.
3. **ONU & Power Clues** — upstream loss/reset clues; optical power/charger voltage are explicitly reported as **not measurable** from a browser/WebView.
4. **Bandwidth & Routing** — bufferbloat, package ratio, local/BDIX vs international comparison (optional), APAC/SIN edge check.

### Package / Loss Check
- Enter your ISP package Mbps to compare measured download vs package, with ratio and loss bars.
- Changing the package value updates diagnostics, verdict, and report immediately.

### Summary / Report
- **Bengali short report** generated only from tests you actually ran.
- **One-click Copy Report** with confirmation toast (clipboard with textarea fallback).
- ISP/ASN auto lookup during a test, plus manual **ISP override** (persisted).
- **Full Refresh** re-runs the full on-demand flow.

### FR Agent (on-device, on-demand chat)
- Chat-style assistant built into the page (`frontend/agent.js`) — **no external AI API, no chat data leaves the device**.
- Understands English and Bengali/Banglish commands, for example:
  - `speed test` / `run speed test` / `স্পিড টেস্ট করো` — runs the on-demand speed test
  - `result` / `রেজাল্ট` — shows the measured summary
  - `explain` / `কেন slow` — explains diagnostics with Measured vs Inferred clear
  - `package 100` / `প্যাকেজ ১০০` — saves your package and compares measured download
  - `copy report` / `রিপোর্ট কপি` — copies the report
  - `my isp` / `আমার isp` — shows ISP/edge/settings from the last run
  - `stop` / `থামাও` — aborts the active test
- Tests started from the main **Start Test** button report progress/results in the agent chat too.
- The agent never runs anything on its own; same strictly on-demand rules apply.

### Brand logo
- Bundled logo: `frontend/assets/fr-isp-test.png` (legacy `FRISPTest.png` also accepted).
- `Logo` button lets the user pick a local image (persisted as a data URL when storage allows).
- If no logo loads, a clean inline SVG `FR` fallback is shown — never a broken image icon.

## Project structure

```text
fr-isp-test/
├── backend/
│   ├── main.py                 # FastAPI API + /api/st/* + static frontend serving
│   └── requirements.txt
├── frontend/
│   ├── index.html              # All-in-one app page
│   ├── styles.css              # Dark responsive UI
│   ├── app.js                  # UI controller: speed test, diagnostics, report, settings
│   ├── agent.js                # FR Agent: on-device chat command router
│   ├── speedtest-engine.js     # On-demand ping/download/upload/bufferbloat engine
│   ├── speedtest-config.js     # Settings persistence + endpoint resolution
│   ├── diagnostics.js          # Measured/Inferred logical checks + verdict
│   ├── brand.js                # Logo loader/picker/fallback
│   ├── assets/
│   │   ├── fr-isp-test.png
│   │   └── FRISPTest.png
│   └── speedtest/index.html    # Legacy route, redirects to ../index.html
├── android-config/             # Overlays applied during APK build
│   ├── network_security_config.xml
│   └── ...
├── scripts/
│   ├── run-termux.sh
│   ├── copy-logo-from-sdcard.sh
│   └── make-android-icons.sh
├── .github/workflows/build-apk.yml
├── capacitor.config.json
├── package.json
├── .gitignore
└── README.md
```

## 1) Run in Termux / Linux (FastAPI + Frontend)

### A. Install packages (one time)

```bash
pkg update -y
pkg upgrade -y
pkg install -y python git nodejs-lts openssl-tool
pkg install -y python-psutil iproute2 inetutils   # useful on Android/Termux
```

### B. Set up Python env and start

```bash
cd ~/projects/fr-isp-test

python -m venv .venv
source .venv/bin/activate

pip install --upgrade pip
pip install -r backend/requirements.txt

python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

Open in browser: `http://127.0.0.1:8000`

Or use the helper script:

```bash
chmod +x scripts/run-termux.sh
./scripts/run-termux.sh
```

> On Termux, if `pip install psutil` tries to compile, install `python-psutil` via `pkg` first; `requirements.txt` accepts the installed version.

### C. What runs where
- Frontend files are served by FastAPI at the root URL (`/`).
- When the page is served by FastAPI, `Auto` mode automatically adds the same-origin self-hosted endpoint and uses `/api/gateway` + `/api/public-ip` for optional diagnostics.
- Opening the frontend without FastAPI still works for Cloudflare/GitHub speed tests; diagnostics that need the backend report “not measured”.

## 2) Android APK (Capacitor)

The APK bundles the **frontend UI**. International speed tests work directly from the WebView; local gateway/self-hosted features require the FastAPI backend.

1. Run the backend in Termux (see above).
2. Open the FR ISP Test app.
3. In **Settings**, set `Endpoint mode` to `Self-hosted FastAPI backend` (or keep `Auto` and fill API base URL).
4. Set Backend API base URL to `http://127.0.0.1:8000`, tap **Save settings**.
5. Tap **Start Test**.

You can also point to a backend on another device in the same LAN, e.g. `http://192.168.0.10:8000`.

## 3) GitHub Actions APK build

Workflow: `.github/workflows/build-apk.yml`

It will:
- Install Node + Java + Android SDK
- Install npm dependencies
- Create the Capacitor Android project (`npx cap add android`) if missing
- Sync frontend assets
- Apply Android cleartext/network config overlays
- Generate launcher icons from the bundled logo
- Build a **Debug APK**
- Upload artifact **FR-ISP-Test-apk** containing `FR-ISP-Test.apk`

Trigger: push to `main`/`master` or manual `workflow_dispatch`.

Download: GitHub repo → **Actions** → latest workflow run → **Artifacts** → `FR-ISP-Test-apk`.

## 4) Local APK build (optional, PC/Linux)

```bash
npm install
npx cap add android
npx cap sync android
cp android-config/network_security_config.xml android/app/src/main/res/xml/network_security_config.xml
# merge AndroidManifest cleartext settings as needed
cd android
./gradlew assembleDebug
```

APK output: `android/app/build/outputs/apk/debug/app-debug.apk`

## API endpoints

All API endpoints are on-demand and send `Cache-Control: no-store`.

### Speed-test engine (self-hosted)
- `GET /api/st/ping` — tiny CORS-friendly latency probe
- `GET /api/st/info` — edge/server metadata (optional env: `FR_ST_REGION`, `FR_ST_CITY`, `FR_ST_COUNTRY`, `FR_ST_COLO`, `FR_ST_IP`)
- `GET /api/st/download?bytes=N` — streams N bytes (1 KB–50 MB cap), no cache
- `POST /api/st/upload` — accepts and discards raw/multipart bytes

### Diagnostics / helpers
- `GET /api/health`
- `GET /api/public-ip` — on-demand public IP/ISP lookup for the report
- `GET /api/gateway` — gateway IP + gateway ping (used for local-hop clues)
- `GET /api/router-info`
- `GET /api/onu-check`
- `GET /api/cable-check`
- `GET /api/bandwidth-pressure?window_sec=2`
- `GET /api/speed-test?mode=quick|full` — server-side speed measurement (kept for API compatibility)
- `GET /api/new-setup`
- `GET /api/dynamic-setup`

## Accuracy / honesty notes

- **Measured:** request RTT, jitter, request loss, download/upload bytes & throughput observed by the device, loaded-latency probes, local/gateway ping when backend is available, link online/offline events.
- **Inferred:** possible weak Wi-Fi/cable/RJ45 issue, ONU/ISP congestion, bufferbloat cause, package ratio diagnosis, routing mismatch.
- **Not measurable from browser/WebView:** ONU optical power, charger voltage, PPPoE session state, router WAN counters. The app says so explicitly instead of inventing numbers.
- Speed results are measured over international routing (Cloudflare APAC / configured endpoint) — not BDIX/local cache or ISP-whitelisted CDN speed. Local/BDIX baseline is an optional separate probe.

## Security / privacy

- No background scanning or telemetry.
- No startup network requests.
- Public IP/ISP lookup runs only when you start a test.
- FR Agent chat is processed locally by deterministic JS rules; chat messages are kept in memory only and are never sent to any server or stored.
- Endpoint URLs, package value, ISP override, and optional logo are stored locally in `localStorage` only.
- Speed test uses public endpoints (`speed.cloudflare.com` / `raw.githubusercontent.com`) only when you press **Start Test**.
