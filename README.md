# FR ISP Test

Lightweight, fast, on-demand **ISP / Router / ONU / Local Line / Bandwidth** diagnostic app.

- **Backend:** FastAPI (Python)
- **Frontend:** HTML/CSS/JS (mobile-friendly, no framework)
- **Android APK:** Capacitor + GitHub Actions
- **Designed for:** Termux on Android (local run) and public GitHub hosting/build

## Key rule: strictly on-demand
- **No auto scan on startup.**
- **No background polling.**
- Each button triggers **only its own API endpoint**.
- Results are labeled as **Measured** or **Heuristic** where appropriate.

## Features (on-demand buttons)
1. **New Setup** (`/api/new-setup`)  
   Baseline only: gateway, router identity hint, public ISP/IP hint, interfaces.
2. **Dynamic Setup** (`/api/dynamic-setup`)  
   Live status only: gateway ping, external ping, public ISP/IP, local bandwidth pressure snapshot.
3. **ISP Speed Test** (`/api/speed-test?mode=quick`)  
   Download, upload, ping, jitter, bufferbloat, estimated package tier.
4. **Router Check** (`/api/router-info`)  
   Gateway reachability, admin page signal, brand/model heuristic.
5. **ONU Check** (`/api/onu-check`)  
   Gateway/ONU candidate reachability and power/line heuristic hints.
6. **Cable / RJ45 Check** (`/api/cable-check`)  
   Link speed / error-drop heuristics for local line issues.
7. **Bandwidth Pressure** (`/api/bandwidth-pressure?window_sec=2`)  
   Local interface RX/TX usage snapshot.
8. **Gateway Ping** (`/api/gateway`)  
   Default gateway IP and ping only.

## Report
- Generates a **Bangla short report** from the tests you actually ran.
- **One-click Copy Report** button copies the report to clipboard with confirmation.
- Includes ISP/line, router, ONU, speed/package, Cat5/Cat6/RJ45/adapter hints, bandwidth pressure.

## App icon / logo
The app uses:
- `/sdcard/Download/FRISPTest.png` (source on Android/Termux)
- Bundled copy: `frontend/assets/FRISPTest.png`

If the logo is missing in UI, a clean `FR` fallback is shown.

---

## Project structure
```text
fr-isp-test/
├── backend/
│   ├── main.py
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── assets/
│       └── FRISPTest.png
├── android-config/                  # Overlays applied during APK build
│   ├── AndroidManifest.xml
│   ├── network_security_config.xml
│   └── styles.xml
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

---

## 1) Run in Termux (Android) - FastAPI + HTML

### A. Install packages (one time)
```bash
pkg update -y
pkg upgrade -y
pkg install -y python git nodejs-lts openssl-tool

# optional but useful for ping/ip tools (usually available)
pkg install -y iproute2 inetutils
```

### B. Go to project and set up Python env
```bash
cd ~/projects/fr-isp-test

python -m venv .venv
source .venv/bin/activate

pip install --upgrade pip
pip install -r backend/requirements.txt
```

### C. Copy the official logo (if available)
```bash
mkdir -p frontend/assets
cp /sdcard/Download/FRISPTest.png frontend/assets/FRISPTest.png
```

> If Termux cannot access `/sdcard`, run once: `termux-setup-storage`

### D. Start the server
```bash
cd ~/projects/fr-isp-test
source .venv/bin/activate
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

Open in browser:
- http://127.0.0.1:8000

### E. Quick run script
```bash
chmod +x scripts/run-termux.sh
./scripts/run-termux.sh
```

---

## 2) Use the APK (frontend) with a local backend
The APK contains the **UI**. Network diagnostics are performed by the **FastAPI backend**.

For full diagnostics on phone:
1. Run backend in Termux (see above).
2. Open the FR ISP Test app.
3. Open **API সেটিংস (Local/Termux)** at the bottom.
4. Set API Base URL to: `http://127.0.0.1:8000`
5. Tap **Save**.
6. Run any on-demand test button.

You can also point to a backend running on another device in the same LAN, e.g. `http://192.168.0.10:8000`.

---

## 3) Push to a PUBLIC GitHub repository (Termux)

> Replace `YOUR_GITHUB_USERNAME` and repo name if needed.

```bash
cd ~/projects/fr-isp-test

git init
git branch -M main
git add .
git commit -m "Initial FR ISP Test (FastAPI + on-demand diagnostics + Capacitor APK workflow)"

# Create a PUBLIC repo on GitHub first (named fr-isp-test), then:
git remote add origin https://github.com/YOUR_GITHUB_USERNAME/fr-isp-test.git
git push -u origin main
```

### If you use GitHub CLI (`gh`)
```bash
pkg install -y gh
gh auth login
cd ~/projects/fr-isp-test
git init
git add .
git commit -m "Initial FR ISP Test"
gh repo create fr-isp-test --public --source=. --remote=origin --push
```

---

## 4) GitHub Actions APK build
Workflow file: `.github/workflows/build-apk.yml`

It will:
- Install Node + Java + Android SDK
- Install npm dependencies
- Create Capacitor Android project (`npx cap add android`) if missing
- Sync frontend assets
- Apply Android cleartext/network config overlays
- Generate launcher icons from `frontend/assets/FRISPTest.png`
- Build **Debug APK**
- Upload artifact named **FR-ISP-Test-apk** containing `FR-ISP-Test.apk`

### Trigger
- Push to `main` (or manual `workflow_dispatch` from GitHub Actions tab)

### Download APK
GitHub repo → **Actions** → latest workflow run → **Artifacts** → download `FR-ISP-Test-apk`.

---

## 5) Local APK build (PC/Linux, optional)
```bash
npm install
npx cap add android
npx cap sync android
bash scripts/make-android-icons.sh
cp android-config/network_security_config.xml android/app/src/main/res/xml/network_security_config.xml
# then merge manifest/network settings as needed
cd android
./gradlew assembleDebug
```

The debug APK will be at:
`android/app/build/outputs/apk/debug/app-debug.apk`

---

## API endpoints (all on-demand)
- `GET /api/health`
- `GET /api/gateway`
- `GET /api/router-info`
- `GET /api/onu-check`
- `GET /api/cable-check`
- `GET /api/bandwidth-pressure?window_sec=2`
- `GET /api/speed-test?mode=quick`
- `GET /api/new-setup`
- `GET /api/dynamic-setup`

## Notes / honesty about measurements
- **Measured:** ping/latency, packet loss, download/upload throughput observed by the device, local interface counters.
- **Heuristic:** router model guess from admin page signals, ONU/internal power/line inference, package tier estimate, ISP-to-router WAN capability proxy.
- Phones usually cannot read router WAN counters or ONU optical stats directly; the app reports this transparently.

## Security / privacy
- No background scanning.
- No telemetry sent by the app itself.
- Speed test uses public endpoints (`speed.cloudflare.com`) only when you click the speed test.
- Public IP/ISP lookup (ipapi/ipinfo) is used only for New/Dynamic setup actions.
