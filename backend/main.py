import asyncio
import os
import platform
import re
import socket
import subprocess
import time
from typing import Any, Dict, List, Optional

import httpx
import psutil
from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

APP_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.abspath(os.path.join(APP_DIR, "..", "frontend"))

app = FastAPI(title="FR ISP Test API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)


@app.middleware("http")
async def _no_store_api_responses(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
    return response


def _run_cmd(cmd: List[str], timeout: float = 3.0) -> Dict[str, Any]:
    try:
        p = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
        )
        return {
            "ok": p.returncode == 0,
            "code": p.returncode,
            "out": (p.stdout or "").strip(),
            "err": (p.stderr or "").strip(),
        }
    except FileNotFoundError:
        return {"ok": False, "code": 127, "out": "", "err": f"not found: {cmd[0]}"}
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": -1, "out": "", "err": "timeout"}
    except Exception as e:
        return {"ok": False, "code": -2, "out": "", "err": str(e)}


def _default_gateway() -> Optional[str]:
    r = _run_cmd(["ip", "route"], timeout=2)
    if r["ok"]:
        m = re.search(r"default\s+via\s+([0-9a-fA-F\.:]+)", r["out"])
        if m:
            return m.group(1)
        for line in r["out"].splitlines():
            if line.startswith("default") and "via" in line:
                parts = line.split()
                try:
                    return parts[parts.index("via") + 1]
                except Exception:
                    pass
    try:
        with open("/proc/net/route", "r", encoding="utf-8", errors="ignore") as f:
            lines = f.read().strip().splitlines()
        for line in lines[1:]:
            fields = line.split()
            if len(fields) >= 4:
                dest = fields[1]
                gateway_hex = fields[2]
                flags = int(fields[3], 16)
                if dest == "00000000" and flags & 2:
                    b = bytes.fromhex(gateway_hex)
                    ip = ".".join(str(x) for x in reversed(b))
                    if ip != "0.0.0.0":
                        return ip
    except Exception:
        pass
    return None


def _ping_host(host: str, count: int = 4, timeout_s: int = 1) -> Dict[str, Any]:
    cmd = ["ping", "-c", str(count), "-W", str(timeout_s), host]
    r = _run_cmd(cmd, timeout=timeout_s * count + 2)
    out = (r["out"] + "\n" + r["err"]).strip()
    result: Dict[str, Any] = {
        "host": host,
        "ok": r["ok"],
        "sent": count,
        "received": 0,
        "loss_percent": None,
        "min_ms": None,
        "avg_ms": None,
        "max_ms": None,
        "jitter_ms": None,
        "raw": out[-1200:],
    }
    m = re.search(r"(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets )?received", out)
    if m:
        sent = int(m.group(1))
        recv = int(m.group(2))
        result["sent"] = sent
        result["received"] = recv
        result["loss_percent"] = round(((sent - recv) / sent) * 100, 1) if sent else None
    m = re.search(r"=\s*([0-9.]+)/([0-9.]+)/([0-9.]+)/([0-9.]+)\s*ms", out)
    if m:
        result["min_ms"] = float(m.group(1))
        result["avg_ms"] = float(m.group(2))
        result["max_ms"] = float(m.group(3))
        result["jitter_ms"] = float(m.group(4))
    else:
        m = re.search(r"min/avg/max(?:/mdev)?\s*=\s*([0-9.]+)/([0-9.]+)/([0-9.]+)(?:/([0-9.]+))?\s*ms", out)
        if m:
            result["min_ms"] = float(m.group(1))
            result["avg_ms"] = float(m.group(2))
            result["max_ms"] = float(m.group(3))
            if m.group(4):
                result["jitter_ms"] = float(m.group(4))
    if result["jitter_ms"] is None and result["min_ms"] is not None and result["max_ms"] is not None:
        result["jitter_ms"] = round(max(0.0, result["max_ms"] - result["min_ms"]), 2)
    return result


def _iface_summary() -> List[Dict[str, Any]]:
    items = []
    try:
        stats = psutil.net_if_stats()
        addrs = psutil.net_if_addrs()
        for name, st in stats.items():
            if name.lower().startswith("lo"):
                continue
            addr_list = []
            for a in addrs.get(name, []):
                if a.family in (socket.AF_INET, socket.AF_INET6):
                    addr_list.append({"family": "IPv4" if a.family == socket.AF_INET else "IPv6", "address": a.address})
            items.append({
                "name": name,
                "isup": st.isup,
                "speed_mbps": st.speed if st.speed and st.speed > 0 else None,
                "mtu": st.mtu,
                "duplex": str(st.duplex),
                "addresses": addr_list,
            })
    except Exception as e:
        items.append({"error": str(e)})
    items.sort(key=lambda x: (not x.get("isup", False), x.get("name", "")))
    return items


def _link_heuristics() -> Dict[str, Any]:
    hints: List[str] = []
    details: Dict[str, Any] = {}
    sys_net = "/sys/class/net"
    try:
        if os.path.isdir(sys_net):
            for iface in sorted(os.listdir(sys_net)):
                if not (iface.startswith("eth") or iface.startswith("usb") or iface.startswith("rndis") or iface.startswith("en")):
                    continue
                base = os.path.join(sys_net, iface)
                entry: Dict[str, Any] = {}
                for key in ("carrier", "operstate", "speed", "duplex"):
                    p = os.path.join(base, key)
                    if os.path.exists(p):
                        try:
                            entry[key] = open(p).read().strip()
                        except Exception:
                            pass
                if entry:
                    details[iface] = entry
                    speed = entry.get("speed")
                    if speed and speed.lstrip("-").isdigit():
                        sp = int(speed)
                        entry["speed_mbps"] = sp
                        if 0 < sp < 100:
                            hints.append(f"{iface} লিংক স্পিড {sp} Mbps (100 Mbps-এর কম) — Cat5/Cat6, RJ45 punching বা কেবলে সমস্যা সম্ভাব্য।")
                    if entry.get("carrier") == "0":
                        hints.append(f"{iface} carrier নেই (physical link down)।")
    except Exception as e:
        details["sysfs_error"] = str(e)

    r = _run_cmd(["ip", "-s", "link"], timeout=2)
    if r["ok"]:
        blocks = re.split(r"\n(?=\d+: )", r["out"])
        for b in blocks:
            m = re.match(r"\d+:\s+([^:]+):", b)
            if not m:
                continue
            name = m.group(1).split("@")[0]
            if name == "lo":
                continue
            nums = re.findall(r"RX:\s+bytes\s+packets\s+errors\s+dropped[^\n]*\n\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)", b)
            txnums = re.findall(r"TX:\s+bytes\s+packets\s+errors\s+dropped[^\n]*\n\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)", b)
            if nums:
                _, rx_packets, rx_err, rx_drop = [int(x) for x in nums[0]]
                info = details.setdefault(name, {})
                info.update({"rx_errors": rx_err, "rx_dropped": rx_drop, "rx_packets": rx_packets})
                if rx_packets > 50 and (rx_err + rx_drop) / max(rx_packets, 1) > 0.01:
                    hints.append(f"{name} RX error/drop বেশি ({rx_err} err, {rx_drop} drop) — লোকাল লাইন/RJ45/কানেক্টর চেক করুন।")
            if txnums:
                _, tx_packets, tx_err, tx_drop = [int(x) for x in txnums[0]]
                info = details.setdefault(name, {})
                info.update({"tx_errors": tx_err, "tx_dropped": tx_drop, "tx_packets": tx_packets})
                if tx_packets > 50 and (tx_err + tx_drop) / max(tx_packets, 1) > 0.01:
                    hints.append(f"{name} TX error/drop বেশি ({tx_err} err, {tx_drop} drop) — লোকাল লাইন/RJ45/কানেক্টর চেক করুন।")
    return {"interfaces": details, "hints": hints, "label": "Measured/Heuristic"}


async def _fetch_bytes(url: str, max_bytes: int, timeout: float) -> Dict[str, Any]:
    t0 = time.perf_counter()
    total = 0
    status = None
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True, headers={"User-Agent": "FR-ISP-Test/1.0"}) as client:
            async with client.stream("GET", url) as resp:
                status = resp.status_code
                async for chunk in resp.aiter_bytes(chunk_size=65536):
                    total += len(chunk)
                    if total >= max_bytes:
                        break
    except Exception as e:
        dt = time.perf_counter() - t0
        return {"ok": False, "bytes": total, "seconds": round(dt, 3), "mbps": 0.0, "status": status, "error": str(e)}
    dt = time.perf_counter() - t0
    mbps = (total * 8 / 1_000_000) / dt if dt > 0 else 0.0
    return {"ok": True, "bytes": total, "seconds": round(dt, 3), "mbps": round(mbps, 2), "status": status, "error": None}


async def _upload_bytes(url: str, size_bytes: int, timeout: float) -> Dict[str, Any]:
    payload = os.urandom(min(size_bytes, 4_000_000))
    # if larger requested, send in chunks via generator
    async def gen():
        remaining = size_bytes
        chunk = payload
        while remaining > 0:
            take = min(len(chunk), remaining)
            yield chunk[:take]
            remaining -= take

    t0 = time.perf_counter()
    status = None
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True, headers={"User-Agent": "FR-ISP-Test/1.0"}) as client:
            resp = await client.post(url, content=gen(), headers={"Content-Type": "application/octet-stream"})
            status = resp.status_code
            ok = 200 <= resp.status_code < 500  # cloudflare __up may return various codes; upload still measured
    except Exception as e:
        dt = time.perf_counter() - t0
        return {"ok": False, "bytes": size_bytes, "seconds": round(dt, 3), "mbps": 0.0, "status": status, "error": str(e)}
    dt = time.perf_counter() - t0
    mbps = (size_bytes * 8 / 1_000_000) / dt if dt > 0 else 0.0
    return {"ok": ok, "bytes": size_bytes, "seconds": round(dt, 3), "mbps": round(mbps, 2), "status": status, "error": None}


def _estimate_tier(download_mbps: float) -> str:
    tiers = [3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000]
    if download_mbps <= 0:
        return "অজানা"
    best = min(tiers, key=lambda t: abs(t - download_mbps))
    return f"~{best} Mbps (আনুমানিক)"


def _bufferbloat_grade(baseline_ms: Optional[float], loaded_ms: Optional[float]) -> Dict[str, Any]:
    if baseline_ms is None or loaded_ms is None:
        return {"delta_ms": None, "grade": "অজানা", "note": "পর্যাপ্ত ডেটা নেই (Heuristic)"}
    delta = max(0.0, loaded_ms - baseline_ms)
    if delta <= 15:
        grade = "A (চমৎকার)"
    elif delta <= 30:
        grade = "B (ভালো)"
    elif delta <= 60:
        grade = "C (মোটামুটি)"
    elif delta <= 120:
        grade = "D (খারাপ)"
    else:
        grade = "F (খুব খারাপ)"
    return {"delta_ms": round(delta, 2), "grade": grade, "note": "লোডের সময় ping বেড়েছে" if delta > 30 else "লোডের সময় ping মোটামুটি স্থিতিশীল"}


async def _public_ip_info() -> Dict[str, Any]:
    # On-demand only. Used for ISP name hint.
    urls = [
        "https://ipapi.co/json/",
        "https://ipinfo.io/json",
    ]
    async with httpx.AsyncClient(timeout=5.0, follow_redirects=True, headers={"User-Agent": "FR-ISP-Test/1.0"}) as client:
        for url in urls:
            try:
                r = await client.get(url)
                if r.status_code != 200:
                    continue
                data = r.json()
                # normalize
                ip = data.get("ip") or data.get("query")
                org = data.get("org") or data.get("asn") or data.get("isp")
                city = data.get("city")
                country = data.get("country_name") or data.get("country")
                asn = data.get("asn") or data.get("as")
                return {"ok": True, "ip": ip, "isp": org, "asn": asn, "city": city, "country": country, "source": url}
            except Exception:
                continue
    return {"ok": False, "error": "Public IP/ISP info unavailable"}


@app.get("/api/health")
def health():
    return {"ok": True, "name": "FR ISP Test", "version": "1.0.0"}


@app.get("/api/public-ip")
async def api_public_ip():
    """On-demand public IP / ISP lookup (used only when the user starts a test)."""
    return await _public_ip_info()


# ---------------------------------------------------------------------------
# Self-hosted speed test endpoints (used by frontend when mode=self-hosted/auto)
# ---------------------------------------------------------------------------
_ST_BLOCK = os.urandom(65536)


@app.get("/api/st/ping")
def api_st_ping():
    return StreamingResponse(
        iter([b"ok"]),
        media_type="text/plain",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


@app.get("/api/st/info")
def api_st_info():
    info: Dict[str, Any] = {
        "ok": True,
        "provider": "FR ISP Test backend",
        "server": "FastAPI (self-hosted)",
        "region": os.environ.get("FR_ST_REGION", "Self-hosted / local"),
    }
    env_map = (
        ("colo", "FR_ST_COLO"),
        ("city", "FR_ST_CITY"),
        ("loc", "FR_ST_COUNTRY"),
        ("country", "FR_ST_COUNTRY"),
        ("ip", "FR_ST_IP"),
    )
    for key, env_name in env_map:
        value = os.environ.get(env_name)
        if value:
            info[key] = value
    return info


@app.get("/api/st/download")
def api_st_download(bytes: int = Query(1_000_000, ge=1024, le=50_000_000)):
    """Streams the requested number of bytes (capped at 50 MB) with no caching."""
    total = max(1024, min(int(bytes), 50_000_000))

    def generate():
        remaining = total
        while remaining > 0:
            take = min(remaining, len(_ST_BLOCK))
            yield _ST_BLOCK[:take]
            remaining -= take

    headers = {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "Pragma": "no-cache",
        "Expires": "0",
        "Content-Length": str(total),
    }
    return StreamingResponse(generate(), media_type="application/octet-stream", headers=headers)


@app.post("/api/st/upload")
async def api_st_upload(request: Request):
    """Accepts and discards upload bytes (supports raw binary and multipart/form-data)."""
    received = 0
    async for chunk in request.stream():
        received += len(chunk or b"")
    return {"ok": True, "received_bytes": received}


@app.get("/api/gateway")
def api_gateway():
    gw = _default_gateway()
    ping = _ping_host(gw, count=4, timeout_s=1) if gw else None
    return {
        "ok": gw is not None,
        "gateway_ip": gw,
        "gateway_ping": ping,
        "note": "ডিফল্ট গেটওয়ে (রাউটার) এর IP এবং ping পরিমাপ করা হয়েছে।" if gw else "ডিফল্ট গেটওয়ে পাওয়া যায়নি।",
        "label": "Measured",
    }


@app.get("/api/router-info")
async def api_router_info():
    gw = _default_gateway()
    info: Dict[str, Any] = {
        "ok": gw is not None,
        "gateway_ip": gw,
        "reachable": False,
        "http": None,
        "hints": [],
        "label": "Measured/Heuristic",
    }
    if not gw:
        info["hints"].append("গেটওয়ে পাওয়া যায়নি, রাউটার তথ্য পড়া সম্ভব নয়।")
        return info
    ping = _ping_host(gw, count=2, timeout_s=1)
    info["gateway_ping"] = ping
    info["reachable"] = bool((ping.get("received") or 0) > 0)

    urls = [f"http://{gw}/", f"http://{gw}:80/"]
    async with httpx.AsyncClient(timeout=3.0, follow_redirects=True, headers={"User-Agent": "FR-ISP-Test/1.0"}) as client:
        for url in urls:
            try:
                r = await client.get(url)
                text = r.text[:20000] if r.text else ""
                title = None
                m = re.search(r"<title[^>]*>(.*?)</title>", text, re.IGNORECASE | re.DOTALL)
                if m:
                    title = re.sub(r"\s+", " ", m.group(1)).strip()[:120]
                server = r.headers.get("server")
                www = r.headers.get("www-authenticate")
                info["http"] = {
                    "url": str(r.url),
                    "status": r.status_code,
                    "title": title,
                    "server": server,
                    "www_authenticate": www[:120] if www else None,
                }
                blob = " ".join([title or "", server or "", text[:2000]])
                hints = []
                for brand in ["TP-Link", "Tenda", "MikroTik", "Huawei", "ZTE", "Netis", "D-Link", "TOTOLINK", "Mercusys", "Xiaomi", "Ruijie", "OpenWrt", "Cudy"]:
                    if re.search(brand, blob, re.IGNORECASE):
                        hints.append(f"সম্ভাব্য ব্র্যান্ড/ফার্মওয়্যার: {brand} (Heuristic)")
                mm = re.search(r"\b(Archer\s?[A-Z0-9-]+|TL-[A-Z0-9-]+|HG[0-9A-Z-]+|EG[0-9A-Z-]+|F3|F6|AC[0-9]+|AX[0-9]+|N300)\b", blob, re.IGNORECASE)
                if mm:
                    hints.append(f"সম্ভাব্য মডেল সংকেত: {mm.group(1)} (Heuristic)")
                info["hints"].extend(hints)
                break
            except Exception:
                continue

    if not info["reachable"]:
        info["hints"].append("গেটওয়েতে ping যাচ্ছে না — রাউটার বন্ধ/ডিসকানেক্ট, পাওয়ার অ্যাডাপ্টার বা LAN/Wi-Fi সমস্যা হতে পারে।")
    if info["reachable"] and not info.get("http"):
        info["hints"].append("গেটওয়ে ping করছে কিন্তু HTTP অ্যাডমিন পেজ পাওয়া যায়নি (এটা স্বাভাবিকও হতে পারে)।")
    return info


@app.get("/api/onu-check")
def api_onu_check():
    gw = _default_gateway()
    gw_ping = _ping_host(gw, count=3, timeout_s=1) if gw else None
    # common ONU/ONT local IPs (only probed when this endpoint is explicitly called)
    candidates = ["192.168.1.1", "192.168.100.1", "192.168.0.1", "10.0.0.1"]
    # avoid duplicating gateway
    seen = set()
    probes = []
    reachable_candidates = []
    for ip in candidates:
        if ip in seen:
            continue
        seen.add(ip)
        if gw and ip == gw:
            continue
        p = _ping_host(ip, count=2, timeout_s=1)
        probes.append(p)
        if (p.get("received") or 0) > 0:
            reachable_candidates.append(ip)

    hints = []
    gw_ok = bool(gw_ping and (gw_ping.get("received") or 0) > 0)
    if not gw:
        hints.append("ডিফল্ট গেটওয়ে পাওয়া যায়নি — ONU/রাউটার সংযোগ বা নেটওয়ার্ক কনফিগারেশন চেক করুন।")
    elif not gw_ok:
        hints.append("গেটওয়ে unreachable — ONU/রাউটার পাওয়ার অ্যাডাপ্টার, ফাইবার/লাইন ঢিলা, বা ডিভাইস বন্ধ থাকতে পারে।")
    else:
        hints.append("গেটওয়ে reachable আছে। ONU আলাদা ডিভাইস হলে তার পাওয়ার/LOS/লিংক লাইট ফিজিক্যালি চেক করুন।")

    if reachable_candidates:
        hints.append(f"সম্ভাব্য ONU/ডিভাইস IP সাড়া দিয়েছে: {', '.join(reachable_candidates)} (Heuristic)")
    else:
        hints.append("কমন ONU IP গুলোতে আলাদা সাড়া পাওয়া যায়নি (অনেক সেটআপে ONU ব্রিজ মোডে থাকে, এটি স্বাভাবিক)।")

    return {
        "ok": True,
        "gateway_ip": gw,
        "gateway_ping": gw_ping,
        "onu_candidate_probes": probes,
        "reachable_onu_candidates": reachable_candidates,
        "hints": hints,
        "label": "Measured/Heuristic",
        "note": "ফোন থেকে ONU-র ইন্টারনাল স্ট্যাটাস সরাসরি পড়া যায় না; ping/রিচেবিলিটি ভিত্তিক Heuristic ফলাফল দেখানো হলো।",
    }


@app.get("/api/cable-check")
def api_cable_check():
    link = _link_heuristics()
    ifaces = _iface_summary()
    hints = list(link.get("hints", []))
    # Generic heuristic based on interface speeds (where available)
    eth_like = [i for i in ifaces if str(i.get("name", "")).startswith(("eth", "usb", "rndis", "en"))]
    wifi_like = [i for i in ifaces if str(i.get("name", "")).startswith(("wl", "wlan", "ap"))]
    for i in eth_like:
        sp = i.get("speed_mbps")
        if isinstance(sp, int) and 0 < sp < 100:
            hints.append(f"{i.get('name')} reported speed {sp} Mbps — Cat5e/Cat6, RJ45 crimping/punching সমস্যা সম্ভাব্য।")
    if not eth_like:
        hints.append("কোনো ইথারনেট ইন্টারফেস সনাক্ত হয়নি (মোবাইল/ওয়াই-ফাই সেটআপে স্বাভাবিক)। লোকাল Cat5/Cat6 পরীক্ষা করতে ফোনকে USB-LAN অ্যাডাপ্টার/PC দিয়ে টেস্ট করুন।")
    if not hints:
        hints.append("স্পষ্ট লোকাল লাইন ত্রুটি সনাক্ত হয়নি (তবে এটি সীমিত Heuristic চেক)।")
    return {
        "ok": True,
        "interfaces": ifaces,
        "link_details": link.get("interfaces", {}),
        "hints": hints,
        "label": "Measured/Heuristic",
        "note": "RJ45 punching/cable fault নিশ্চিত করতে কেবল টেস্টার/অন্য কেবল দিয়ে ক্রস-চেক সর্বোত্তম।",
    }


@app.get("/api/bandwidth-pressure")
def api_bandwidth_pressure(window_sec: int = Query(2, ge=1, le=5)):
    # Sample local interface counters (on-demand). Not continuous monitoring.
    try:
        c1 = psutil.net_io_counters()
        t1 = time.perf_counter()
        time.sleep(window_sec)
        c2 = psutil.net_io_counters()
        t2 = time.perf_counter()
        dt = max(0.001, t2 - t1)
        rx_bps = (c2.bytes_recv - c1.bytes_recv) * 8 / dt
        tx_bps = (c2.bytes_sent - c1.bytes_sent) * 8 / dt
        rx_mbps = rx_bps / 1_000_000
        tx_mbps = tx_bps / 1_000_000
        total_mbps = rx_mbps + tx_mbps
        # Heuristic pressure label
        if total_mbps < 1:
            level = "নিম্ন (Low)"
        elif total_mbps < 20:
            level = "মাঝারি (Moderate)"
        elif total_mbps < 80:
            level = "উচ্চ (High)"
        else:
            level = "খুব উচ্চ (Very High)"
        return {
            "ok": True,
            "window_sec": window_sec,
            "rx_mbps": round(rx_mbps, 2),
            "tx_mbps": round(tx_mbps, 2),
            "total_mbps": round(total_mbps, 2),
            "pressure_level": level,
            "label": "Measured (local interface counters) + Heuristic level",
            "note": "এটি ডিভাইসের বর্তমান নেটওয়ার্ক ব্যবহারের স্ন্যাপশট; একই নেটওয়ার্কের অন্য ডিভাইসের চাপ আলাদাভাবে ধরা নাও যেতে পারে।",
        }
    except Exception as e:
        return {"ok": False, "error": str(e), "label": "Measured"}


@app.get("/api/speed-test")
async def api_speed_test(mode: str = Query("quick", pattern="^(quick|full)$")):
    """
    On-demand speed/latency test. Measures real throughput from this device to internet.
    ISP-to-router WAN segment cannot be read directly from phone; gateway latency + throughput used as proxy.
    """
    gw = _default_gateway()
    baseline_ping = _ping_host(gw, count=4, timeout_s=1) if gw else None
    ext_ping = _ping_host("1.1.1.1", count=4, timeout_s=1)

    if mode == "full":
        dl_bytes = 25_000_000
        ul_bytes = 2_000_000
        dl_timeout = 25.0
        ul_timeout = 20.0
    else:
        dl_bytes = 8_000_000
        ul_bytes = 1_000_000
        dl_timeout = 15.0
        ul_timeout = 12.0

    dl_url = f"https://speed.cloudflare.com/__down?bytes={dl_bytes}"
    ul_url = "https://speed.cloudflare.com/__up"

    download = await _fetch_bytes(dl_url, max_bytes=dl_bytes, timeout=dl_timeout)
    loaded_ping = _ping_host(gw, count=4, timeout_s=1) if gw else None
    upload = await _upload_bytes(ul_url, size_bytes=ul_bytes, timeout=ul_timeout)

    baseline_ms = (baseline_ping or {}).get("avg_ms")
    loaded_ms = (loaded_ping or {}).get("avg_ms")
    bloat = _bufferbloat_grade(baseline_ms, loaded_ms)

    jitter_ms = ext_ping.get("jitter_ms") if ext_ping else None
    if jitter_ms is None and baseline_ping:
        jitter_ms = baseline_ping.get("jitter_ms")

    ping_ms = ext_ping.get("avg_ms") if ext_ping else (baseline_ping or {}).get("avg_ms")
    loss_pct = ext_ping.get("loss_percent") if ext_ping else (baseline_ping or {}).get("loss_percent")

    # simple health heuristics
    issues = []
    if (baseline_ping or {}).get("avg_ms") and baseline_ping["avg_ms"] > 20:
        issues.append("রাউটার/gateway latency বেশি (Wi-Fi/রাউটার লোড সমস্যা হতে পারে)।")
    if jitter_ms is not None and jitter_ms > 20:
        issues.append("Jitter বেশি (অস্থির সংযোগ/ইন্টারফারেন্স/লাইন সমস্যা)।")
    if loss_pct is not None and loss_pct > 0:
        issues.append("Packet loss পাওয়া গেছে।")
    if download.get("mbps", 0) > 0 and download.get("mbps", 0) < 5:
        issues.append("ডাউনলোড স্পিড কম।")

    return {
        "ok": bool(download.get("ok")),
        "mode": mode,
        "gateway_ip": gw,
        "gateway_ping": baseline_ping,
        "loaded_gateway_ping": loaded_ping,
        "external_ping": ext_ping,
        "download_mbps": download.get("mbps", 0.0),
        "upload_mbps": upload.get("mbps", 0.0),
        "ping_ms": ping_ms,
        "jitter_ms": jitter_ms,
        "packet_loss_percent": loss_pct,
        "bufferbloat": bloat,
        "download_detail": download,
        "upload_detail": upload,
        "estimated_package": _estimate_tier(download.get("mbps", 0.0) or 0.0),
        "issues": issues,
        "labels": {
            "download_upload_ping_jitter": "Measured (device -> internet through current line)",
            "gateway_latency": "Measured (device -> router/gateway)",
            "isp_to_router_wan_proxy": "Heuristic/limited from phone (WAN counter সরাসরি পড়া যায় না)",
            "package_tier": "Heuristic estimate from measured download",
        },
        "note": "রাউটারের WAN সাইড সরাসরি ফোন থেকে অ্যাক্সেসযোগ্য না হলে ISP-to-router লাইন সক্ষমতা gateway latency এবং বাস্তব throughput দিয়ে আনুমানিক করা হয়েছে।",
    }


@app.get("/api/new-setup")
async def api_new_setup():
    """
    New Setup: collect baseline info only (gateway, router probe, public IP/ISP, interfaces).
    No speed test, no ONU candidate probing, no bandwidth sampling.
    """
    gw = _default_gateway()
    gw_ping = _ping_host(gw, count=3, timeout_s=1) if gw else None
    router = await api_router_info()
    public = await _public_ip_info()
    ifaces = _iface_summary()
    return {
        "ok": True,
        "gateway_ip": gw,
        "gateway_ping": gw_ping,
        "router": router,
        "public": public,
        "interfaces": ifaces,
        "label": "Measured/Heuristic",
        "note": "New Setup: শুধু বেসলাইন তথ্য সংগ্রহ করা হয়েছে। স্পিড/ONU/কেবল/ব্যান্ডউইথ চাপ আলাদা বাটনে অন-ডিমান্ড চালান।",
    }


@app.get("/api/dynamic-setup")
async def api_dynamic_setup():
    """
    Dynamic Setup: focused dynamic view (gateway + external latency + public IP/ISP + bandwidth pressure snapshot).
    No speed test, no ONU probing, no cable scan.
    """
    gw = _default_gateway()
    gw_ping = _ping_host(gw, count=4, timeout_s=1) if gw else None
    ext_ping = _ping_host("1.1.1.1", count=4, timeout_s=1)
    public = await _public_ip_info()
    pressure = api_bandwidth_pressure(window_sec=2)
    return {
        "ok": True,
        "gateway_ip": gw,
        "gateway_ping": gw_ping,
        "external_ping": ext_ping,
        "public": public,
        "bandwidth_pressure": pressure,
        "label": "Measured/Heuristic",
        "note": "Dynamic Setup: লাইভ নেটওয়ার্ক অবস্থা (latency/pressure) দেখা হয়েছে। স্পিড টেস্ট বা অন্য ডায়াগনস্টিক অন-ডিমান্ড আলাদা করে চালান।",
    }


# Serve frontend (static CSS/JS/assets + index.html)
if os.path.isdir(FRONTEND_DIR):
    app.mount("/assets", StaticFiles(directory=os.path.join(FRONTEND_DIR, "assets")), name="assets")


@app.get("/")
def index():
    index_path = os.path.join(FRONTEND_DIR, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"ok": False, "error": "frontend not found"}


if os.path.isdir(FRONTEND_DIR):
    # Registered last so every /api/* route keeps priority. Serves styles.css,
    # app.js, speedtest-engine.js, diagnostics.js, brand.js, etc.
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
