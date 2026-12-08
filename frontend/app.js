/**
 * FR ISP Test - Frontend
 * Strictly on-demand: no auto scan/polling on startup.
 * Each button triggers ONLY its own endpoint.
 */
(() => {
  'use strict';

  // ---------- Config ----------
  const API_BASE = (() => {
    // When served by FastAPI, same origin. When opened as file (Capacitor/local), fallback to localhost:8000.
    const o = window.location.origin;
    if (o && o.startsWith('http')) return o;
    return 'http://127.0.0.1:8000';
  })();

  // ---------- State ----------
  const state = {
    busy: false,
    lastAction: null,
    lastResult: null,
    apiOk: null,
    report: {
      generatedAt: null,
      gateway: null,
      router: null,
      onu: null,
      cable: null,
      speed: null,
      pressure: null,
      setup: null,      // new-setup or dynamic-setup
      setupType: null,
      public: null,
    },
  };

  // ---------- Elements ----------
  const $ = (id) => document.getElementById(id);
  const el = {
    apiDot: $('apiDot'),
    apiStatusText: $('apiStatusText'),
    metaGateway: $('metaGateway'),
    metaIsp: $('metaIsp'),
    metaLast: $('metaLast'),
    gaugeDownload: $('gaugeDownload'),
    gaugeUpload: $('gaugeUpload'),
    gaugePing: $('gaugePing'),
    gaugeJitter: $('gaugeJitter'),
    gaugeBloat: $('gaugeBloat'),
    resultTitle: $('resultTitle'),
    resultSubtitle: $('resultSubtitle'),
    resultBadges: $('resultBadges'),
    resultBody: $('resultBody'),
    loading: $('loading'),
    loadingText: $('loadingText'),
    reportText: $('reportText'),
    reportUpdated: $('reportUpdated'),
    copyStatus: $('copyStatus'),
    copyBtnText: $('copyBtnText'),
    btnCopyReport: $('btnCopyReport'),
  };

  const actionButtons = Array.from(document.querySelectorAll('[data-action]'));

  // ---------- Utilities ----------
  const nowBn = () => {
    try {
      return new Date().toLocaleString('bn-BD', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: true,
      });
    } catch {
      return new Date().toLocaleString();
    }
  };

  const fmt = (v, digits = 2) => {
    if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
    return Number(v).toFixed(digits);
  };
  const fmtMs = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? '—' : `${Number(v).toFixed(1)} ms`;
  const fmtPct = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? '—' : `${Number(v).toFixed(1)}%`;
  const safe = (v, fallback = '—') => (v === null || v === undefined || v === '') ? fallback : String(v);
  const yn = (v, yes = 'হ্যাঁ', no = 'না') => v ? yes : no;

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setApiStatus(kind, text) {
    el.apiDot.className = 'dot ' + (kind || '');
    el.apiStatusText.textContent = text;
  }

  function setBusy(busy, label) {
    state.busy = busy;
    actionButtons.forEach(btn => {
      btn.disabled = busy;
      btn.classList.toggle('running', busy && btn.dataset.action === state.lastAction);
    });
    el.loading.classList.toggle('show', busy);
    el.loadingText.textContent = label || 'চলছে...';
    setApiStatus(busy ? 'busy' : (state.apiOk ? 'ok' : (state.apiOk === false ? 'err' : '')), busy ? `API: কাজ চলছে...` : (state.apiOk ? 'API: প্রস্তুত' : (state.apiOk === false ? 'API: সংযোগ সমস্যা' : 'API: চেক হয়নি')));
  }

  function setBadges(items) {
    el.resultBadges.innerHTML = '';
    items.forEach(it => {
      const span = document.createElement('span');
      span.className = `badge ${it.type || 'info'}`;
      span.textContent = it.text;
      el.resultBadges.appendChild(span);
    });
  }

  function kv(label, value, cls) {
    return `<div class="kv"><span class="kv-label">${esc(label)}</span><span class="kv-value ${cls || ''}">${esc(value)}</span></div>`;
  }

  function section(title) {
    return `<div class="section-title">${esc(title)}</div>`;
  }

  function noteBox(text, kind) {
    if (!text) return '';
    return `<div class="note-box ${kind || ''}">${esc(text)}</div>`;
  }

  function list(items) {
    if (!items || !items.length) return '';
    return `<ul class="list">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`;
  }

  function getActiveApiBase() {
    const saved = localStorage.getItem('fr_api_base');
    if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
    return API_BASE;
  }

  async function apiGet(path) {
    const url = getActiveApiBase() + path;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: ctrl.signal,
        cache: 'no-store',
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { ok: false, raw: text }; }
      if (!res.ok) {
        const msg = (data && (data.detail || data.error)) || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      state.apiOk = true;
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  function showError(title, err, subtitle) {
    state.apiOk = false;
    setApiStatus('err', 'API: সংযোগ সমস্যা');
    el.resultTitle.textContent = title;
    el.resultSubtitle.textContent = subtitle || 'রিকোয়েস্টটি সম্পন্ন হয়নি।';
    setBadges([{ type: 'warn', text: 'ত্রুটি' }]);
    const msg = (err && err.name === 'AbortError') ? 'সময় শেষ (timeout)। আবার চেষ্টা করুন।' : (err && err.message ? err.message : String(err));
    el.resultBody.innerHTML = `
      ${noteBox('এই অ্যাকশনটির জন্য পাঠানো রিকোয়েস্ট ব্যর্থ হয়েছে। অন্য টেস্ট স্বয়ংক্রিয়ভাবে চালানো হয়নি।', 'danger')}
      ${section('সমস্যা')}
      <div class="mono">${esc(msg)}</div>
      ${noteBox('লোকাল FastAPI সার্ভার চালু আছে কিনা দেখুন: http://127.0.0.1:8000 (Termux/PC) বা অ্যাপের bundled backend।', '')}
    `;
  }

  function updateHeaderMeta() {
    const g = state.report.gateway;
    if (g && g.gateway_ip) el.metaGateway.textContent = g.gateway_ip;
    const p = state.report.public;
    if (p && (p.isp || p.org)) el.metaIsp.textContent = p.isp || p.org;
    if (state.report.generatedAt) el.metaLast.textContent = state.report.generatedAt;
  }

  function updateGaugesFromSpeed(speed) {
    if (!speed) return;
    el.gaugeDownload.textContent = fmt(speed.download_mbps, 2);
    el.gaugeUpload.textContent = fmt(speed.upload_mbps, 2);
    el.gaugePing.textContent = speed.ping_ms == null ? '—' : Number(speed.ping_ms).toFixed(1);
    el.gaugeJitter.textContent = speed.jitter_ms == null ? '—' : Number(speed.jitter_ms).toFixed(1);
    const g = speed.bufferbloat && speed.bufferbloat.grade ? speed.bufferbloat.grade : '—';
    el.gaugeBloat.textContent = g.replace(/\s*\(.+\)/, '') || '—';
  }
  // ---------- Renderers ----------
  function renderGateway(data) {
    el.resultTitle.textContent = 'Gateway Ping ফলাফল';
    el.resultSubtitle.textContent = 'শুধু ডিফল্ট গেটওয়ে (রাউটার) এর IP ও ping চেক করা হয়েছে।';
    setBadges([{ type: 'measured', text: 'Measured' }, { type: 'info', text: 'শুধু Gateway endpoint' }]);

    const ping = data.gateway_ping || {};
    const loss = ping.loss_percent;
    const avg = ping.avg_ms;
    const quality = (loss === 0 && avg != null && avg <= 5) ? ['ভালো', 'good']
      : (loss != null && loss <= 20 && avg != null && avg <= 30) ? ['মোটামুটি', 'warn']
      : (data.ok ? ['সমস্যার সংকেত', 'bad'] : ['পাওয়া যায়নি', 'bad']);

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Gateway IP', safe(data.gateway_ip, 'পাওয়া যায়নি'), data.gateway_ip ? '' : 'bad')}
        ${kv('Ping গড়', fmtMs(avg), avg != null && avg <= 10 ? 'good' : (avg != null ? 'warn' : ''))}
        ${kv('Jitter (mdev)', fmtMs(ping.jitter_ms))}
        ${kv('Packet Loss', fmtPct(loss), loss === 0 ? 'good' : (loss != null ? 'bad' : ''))}
        ${kv('প্যাকেট (Sent/Received)', `${safe(ping.sent, 0)} / ${safe(ping.received, 0)}`)}
        ${kv('অবস্থা', quality[0], quality[1])}
      </div>
      ${section('ব্যাখ্যা')}
      ${noteBox(data.note || 'গেটওয়ে ping লোকাল রাউটার/ISP-router hop এর নিকটবর্তী সংকেত দেয়।')}
      ${(avg != null && avg > 15) ? noteBox('গেটওয়ে latency বেশি। এটি Wi-Fi ইন্টারফারেন্স, রাউটার ওভারলোড, বা লোকাল নেটওয়ার্ক সমস্যার সংকেত হতে পারে (Heuristic)।', 'warn') : ''}
      ${(!data.ok) ? noteBox('ডিফল্ট গেটওয়ে পাওয়া যায়নি। Wi-Fi/LAN সংযোগ বা রাউটার চেক করুন।', 'danger') : ''}
    `;
  }

  function renderRouter(data) {
    el.resultTitle.textContent = 'Router চেক ফলাফল';
    el.resultSubtitle.textContent = 'রাউটার গেটওয়ে, reachability এবং অ্যাডমিন পেজ সংকেত দেখা হয়েছে।';
    setBadges([{ type: 'measured', text: 'Measured' }, { type: 'heuristic', text: 'Heuristic' }]);

    const ping = data.gateway_ping || {};
    const http = data.http || {};
    const reachable = !!data.reachable;
    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Gateway/Router IP', safe(data.gateway_ip, 'পাওয়া যায়নি'))}
        ${kv('Reachable', reachable ? 'হ্যাঁ (ping পেয়েছে)' : 'না', reachable ? 'good' : 'bad')}
        ${kv('Gateway Ping গড়', fmtMs(ping.avg_ms))}
        ${kv('Packet Loss', fmtPct(ping.loss_percent), (ping.loss_percent === 0) ? 'good' : (ping.loss_percent != null ? 'bad' : ''))}
        ${kv('HTTP Status', safe(http.status, 'পাওয়া যায়নি'))}
        ${kv('Router Title/সংকেত', safe(http.title, 'পাওয়া যায়নি'))}
        ${kv('Server Header', safe(http.server, '—'))}
      </div>
      ${section('সম্ভাব্য Router/Brand সংকেত (Heuristic)')}
      ${data.hints && data.hints.length ? list(data.hints) : noteBox('কোনো নির্দিষ্ট ব্র্যান্ড/মডেল সংকেত পাওয়া যায়নি।', '')}
      ${!reachable ? noteBox('রাউটার/gateway unreachable। সম্ভাব্য কারণ: রাউটার বন্ধ, পাওয়ার অ্যাডাপ্টার সমস্যা, Wi-Fi ডিসকানেক্ট, বা লোকাল কেবল সমস্যা।', 'danger') : ''}
      ${section('নোট')}
      ${noteBox('রাউটার মডেল সবসময় HTTP title থেকে নিশ্চিতভাবে পাওয়া যায় না। এটি Heuristic সংকেত।', 'warn')}
    `;
  }

  function renderOnu(data) {
    el.resultTitle.textContent = 'ONU চেক ফলাফল';
    el.resultSubtitle.textContent = 'ONU/gateway reachability এবং সম্ভাব্য পাওয়ার/লাইন সংকেত দেখা হয়েছে (Heuristic)।';
    setBadges([{ type: 'measured', text: 'Measured (ping)' }, { type: 'heuristic', text: 'Heuristic' }]);

    const ping = data.gateway_ping || {};
    const gwOk = (ping.received || 0) > 0;
    const probes = data.onu_candidate_probes || [];
    const probeLines = probes.map(p => {
      const ok = (p.received || 0) > 0;
      return `${p.host}: ${ok ? 'reachable' : 'no response'} (loss ${safe(p.loss_percent, '—')}%, avg ${safe(p.avg_ms, '—')} ms)`;
    });

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Gateway IP', safe(data.gateway_ip, 'পাওয়া যায়নি'))}
        ${kv('Gateway Reachable', gwOk ? 'হ্যাঁ' : 'না', gwOk ? 'good' : 'bad')}
        ${kv('Gateway Ping গড়', fmtMs(ping.avg_ms))}
        ${kv('Gateway Loss', fmtPct(ping.loss_percent), ping.loss_percent === 0 ? 'good' : (ping.loss_percent != null ? 'warn' : ''))}
        ${kv('সম্ভাব্য ONU IP সাড়া', (data.reachable_onu_candidates && data.reachable_onu_candidates.length) ? data.reachable_onu_candidates.join(', ') : 'না/সনাক্ত নয়')}
        ${kv('চেক টাইপ', 'Ping/Reachability (অন-ডিমান্ড)')}
      </div>
      ${section('ONU/Line সংকেত (Heuristic)')}
      ${list(data.hints || [])}
      ${probeLines.length ? `${section('কমন ONU IP probe (Measured)')}${list(probeLines)}` : ''}
      ${section('নোট')}
      ${noteBox(data.note || 'ফোন থেকে ONU ইন্টারনাল স্ট্যাটাস সরাসরি পাওয়া যায় না; এটি reachability-ভিত্তিক Heuristic চেক।', 'warn')}
    `;
  }

  function renderCable(data) {
    el.resultTitle.textContent = 'Cable / RJ45 চেক ফলাফল';
    el.resultSubtitle.textContent = 'লোকাল ইন্টারফেস/লিংক তথ্য এবং error/drop সংকেত দেখা হয়েছে।';
    setBadges([{ type: 'measured', text: 'Measured (যেখানে পাওয়া গেছে)' }, { type: 'heuristic', text: 'Heuristic' }]);

    const ifaces = data.interfaces || [];
    const rows = ifaces.filter(i => !i.error).slice(0, 8).map(i => {
      const addrs = (i.addresses || []).filter(a => a.family === 'IPv4').map(a => a.address).join(', ') || '—';
      return `${i.name}: ${i.isup ? 'UP' : 'DOWN'}${i.speed_mbps ? `, ${i.speed_mbps} Mbps` : ''}, IPv4: ${addrs}`;
    });

    const linkDetails = data.link_details || {};
    const detailKeys = Object.keys(linkDetails).filter(k => k !== 'sysfs_error');
    const detailLines = detailKeys.map(k => {
      const d = linkDetails[k] || {};
      const parts = [`${k}:`];
      if (d.operstate) parts.push(`state=${d.operstate}`);
      if (d.carrier !== undefined) parts.push(`carrier=${d.carrier}`);
      if (d.speed_mbps !== undefined) parts.push(`speed=${d.speed_mbps}Mbps`);
      if (d.duplex) parts.push(`duplex=${d.duplex}`);
      if (d.rx_errors !== undefined) parts.push(`rx_err=${d.rx_errors}`);
      if (d.rx_dropped !== undefined) parts.push(`rx_drop=${d.rx_dropped}`);
      if (d.tx_errors !== undefined) parts.push(`tx_err=${d.tx_errors}`);
      if (d.tx_dropped !== undefined) parts.push(`tx_drop=${d.tx_dropped}`);
      return parts.join(' ');
    });

    const hasIssue = (data.hints || []).some(h => /সমস্যা|কম|error|drop|নেই|down/i.test(h));
    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('ইন্টারফেস পাওয়া গেছে', String(ifaces.filter(i=>!i.error).length))}
        ${kv('ইথারনেট-জাতীয় ইন্টারফেস', String(ifaces.filter(i => /^(eth|usb|rndis|en)/.test(i.name || '')).length))}
        ${kv('সনাক্ত সমস্যা সংকেত', hasIssue ? 'পাওয়া গেছে' : 'স্পষ্ট নয়', hasIssue ? 'warn' : 'good')}
        ${kv('চেক মোড', 'On-demand local link heuristic')}
      </div>
      ${section('লোকাল লাইন / RJ45 / Adapter সংকেত')}
      ${list(data.hints || [])}
      ${rows.length ? `${section('ইন্টারফেস সারসংক্ষেপ (Measured)')}${list(rows)}` : ''}
      ${detailLines.length ? `${section('লিংক ডিটেইল (Measured)')}${list(detailLines)}` : ''}
      ${section('নোট')}
      ${noteBox(data.note || '', 'warn')}
    `;
  }

  function renderPressure(data) {
    el.resultTitle.textContent = 'Bandwidth Pressure ফলাফল';
    el.resultSubtitle.textContent = 'ডিভাইসের লোকাল ইন্টারফেস কাউন্টার থেকে স্বল্প সময়ের ব্যবহার স্ন্যাপশট নেওয়া হয়েছে।';
    setBadges([{ type: 'measured', text: 'Measured (local counters)' }, { type: 'heuristic', text: 'Heuristic level' }]);

    const total = Number(data.total_mbps || 0);
    const level = data.pressure_level || '—';
    const levelClass = total < 1 ? 'good' : (total < 20 ? '' : (total < 80 ? 'warn' : 'bad'));

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Download ব্যবহার (RX)', `${fmt(data.rx_mbps, 2)} Mbps`)}
        ${kv('Upload ব্যবহার (TX)', `${fmt(data.tx_mbps, 2)} Mbps`)}
        ${kv('মোট ব্যবহার', `${fmt(data.total_mbps, 2)} Mbps`, levelClass)}
        ${kv('চাপের মাত্রা', safe(level), levelClass)}
        ${kv('স্যাম্পল উইন্ডো', `${safe(data.window_sec, 2)} সেকেন্ড`)}
        ${kv('চেক টাইপ', 'On-demand snapshot')}
      </div>
      ${section('ব্যাখ্যা')}
      ${noteBox(data.note || '')}
      ${total >= 20 ? noteBox('বর্তমানে নেটওয়ার্ক ব্যবহার তুলনামূলক বেশি। একই সময়ে অন্য ডিভাইস/অ্যাপ ব্যবহার থাকলে স্পিড টেস্ট ও ping প্রভাবিত হতে পারে (Heuristic)।', 'warn') : noteBox('এই ডিভাইসে তাৎক্ষণিক চাপ কম দেখাচ্ছে। তবে অন্য ডিভাইসের চাপ এই স্ন্যাপশটে ধরা নাও পড়তে পারে।', '')}
    `;
  }
  function renderSpeed(data) {
    el.resultTitle.textContent = 'ISP Speed Test ফলাফল';
    el.resultSubtitle.textContent = 'ডাউনলোড/আপলোড/পিং/জিটার/বাফারব্লোট পরিমাপ করা হয়েছে (অন-ডিমান্ড)।';
    setBadges([
      { type: 'measured', text: 'Measured: speed/latency' },
      { type: 'heuristic', text: 'Heuristic: package/WAN proxy' },
    ]);

    const dl = Number(data.download_mbps || 0);
    const ul = Number(data.upload_mbps || 0);
    const ping = data.ping_ms;
    const jitter = data.jitter_ms;
    const loss = data.packet_loss_percent;
    const bloat = data.bufferbloat || {};
    const gwPing = data.gateway_ping || {};
    const extPing = data.external_ping || {};

    const dlClass = dl >= 25 ? 'good' : (dl >= 8 ? 'warn' : 'bad');
    const pingClass = ping == null ? '' : (ping <= 40 ? 'good' : (ping <= 80 ? 'warn' : 'bad'));
    const jitterClass = jitter == null ? '' : (jitter <= 15 ? 'good' : (jitter <= 30 ? 'warn' : 'bad'));
    const lossClass = loss == null ? '' : (loss === 0 ? 'good' : 'bad');

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Download', `${fmt(dl, 2)} Mbps`, dlClass)}
        ${kv('Upload', `${fmt(ul, 2)} Mbps`, ul >= 5 ? 'good' : (ul > 0 ? 'warn' : ''))}
        ${kv('Ping (External)', fmtMs(ping), pingClass)}
        ${kv('Jitter', fmtMs(jitter), jitterClass)}
        ${kv('Packet Loss', fmtPct(loss), lossClass)}
        ${kv('Bufferbloat', safe(bloat.grade, '—'))}
        ${kv('Gateway Latency', fmtMs(gwPing.avg_ms), (gwPing.avg_ms != null && gwPing.avg_ms <= 10) ? 'good' : (gwPing.avg_ms != null ? 'warn' : ''))}
        ${kv('আনুমানিক ISP প্যাকেজ', safe(data.estimated_package, 'অজানা'))}
      </div>

      ${section('ISP-to-Router লাইন (Proxy/Heuristic)')}
      ${noteBox(`Gateway latency (device→router): ${fmtMs(gwPing.avg_ms)}. বাস্তব throughput: ${fmt(dl,2)} Mbps down / ${fmt(ul,2)} Mbps up. রাউটারের WAN কাউন্টার ফোন থেকে সরাসরি পড়া না গেলে এই মানগুলো ISP-to-router লাইনের কার্যকর সক্ষমতার প্রক্সি হিসেবে ব্যবহার করুন।`, 'warn')}

      ${section('Bufferbloat বিশ্লেষণ')}
      <div class="kv-grid">
        ${kv('লোডের আগে Gateway Ping', fmtMs((data.gateway_ping || {}).avg_ms))}
        ${kv('লোডের পরে Gateway Ping', fmtMs((data.loaded_gateway_ping || {}).avg_ms))}
        ${kv('Ping বৃদ্ধি (Delta)', bloat.delta_ms == null ? '—' : `${fmt(bloat.delta_ms, 2)} ms`)}
        ${kv('গ্রেড', safe(bloat.grade, '—'))}
      </div>
      ${noteBox(safe(bloat.note, ''))}

      ${section('External Ping স্যাম্পল (Measured)')}
      <div class="kv-grid">
        ${kv('Host', safe(extPing.host, '1.1.1.1'))}
        ${kv('Avg / Min / Max', `${fmtMs(extPing.avg_ms)} / ${fmtMs(extPing.min_ms)} / ${fmtMs(extPing.max_ms)}`)}
        ${kv('Jitter (mdev)', fmtMs(extPing.jitter_ms))}
        ${kv('Loss', fmtPct(extPing.loss_percent), (extPing.loss_percent === 0) ? 'good' : (extPing.loss_percent != null ? 'bad' : ''))}
      </div>

      ${(data.issues && data.issues.length) ? `${section('সনাক্ত সংকেত / সমস্যা')}${list(data.issues)}` : `${section('সনাক্ত সংকেত / সমস্যা')}${noteBox('এই টেস্টে কোনো স্পষ্ট বড় সমস্যা সংকেত ধরা পড়েনি।', '')}`}
      ${section('নোট')}
      ${noteBox(data.note || '')}
    `;
  }

  function renderNewSetup(data) {
    el.resultTitle.textContent = 'New Setup (বেসলাইন) ফলাফল';
    el.resultSubtitle.textContent = 'শুধু বেসলাইন তথ্য সংগ্রহ করা হয়েছে। কোনো স্পিড/ONU/কেবল/প্রেশার টেস্ট স্বয়ংক্রিয়ভাবে চালানো হয়নি।';
    setBadges([{ type: 'measured', text: 'Measured' }, { type: 'heuristic', text: 'Heuristic' }, { type: 'info', text: 'শুধু New Setup endpoint' }]);

    const ping = data.gateway_ping || {};
    const router = data.router || {};
    const pub = data.public || {};
    const ifaces = (data.interfaces || []).filter(i => !i.error).slice(0, 6);
    const ifaceLines = ifaces.map(i => `${i.name}: ${i.isup ? 'UP' : 'DOWN'}${i.speed_mbps ? `, ${i.speed_mbps} Mbps` : ''}`);

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Gateway IP', safe(data.gateway_ip, 'পাওয়া যায়নি'))}
        ${kv('Gateway Ping', fmtMs(ping.avg_ms))}
        ${kv('রাউটার Reachable', router.reachable ? 'হ্যাঁ' : 'না', router.reachable ? 'good' : 'warn')}
        ${kv('রাউটার Title', safe((router.http || {}).title, 'পাওয়া যায়নি'))}
        ${kv('ISP (Public)', safe(pub.isp || pub.org, 'পাওয়া যায়নি'))}
        ${kv('Public IP', safe(pub.ip, 'পাওয়া যায়নি'))}
        ${kv('লোকেশন (আনুমানিক)', [pub.city, pub.country].filter(Boolean).join(', ') || '—')}
        ${kv('ইন্টারফেস সংখ্যা', String((data.interfaces || []).filter(i=>!i.error).length))}
      </div>
      ${section('রাউটার সংকেত (Heuristic)')}
      ${list((router.hints || []).slice(0, 5))}
      ${ifaceLines.length ? `${section('নেটওয়ার্ক ইন্টারফেস (Measured)')}${list(ifaceLines)}` : ''}
      ${section('নোট')}
      ${noteBox(data.note || '')}
    `;
  }

  function renderDynamicSetup(data) {
    el.resultTitle.textContent = 'Dynamic Setup (লাইভ অবস্থা) ফলাফল';
    el.resultSubtitle.textContent = 'শুধু লাইভ latency/pressure/IP তথ্য দেখা হয়েছে। স্পিড টেস্ট চালানো হয়নি।';
    setBadges([{ type: 'measured', text: 'Measured' }, { type: 'heuristic', text: 'Heuristic' }, { type: 'info', text: 'শুধু Dynamic Setup endpoint' }]);

    const gp = data.gateway_ping || {};
    const ep = data.external_ping || {};
    const bp = data.bandwidth_pressure || {};
    const pub = data.public || {};

    el.resultBody.innerHTML = `
      <div class="kv-grid">
        ${kv('Gateway IP', safe(data.gateway_ip, 'পাওয়া যায়নি'))}
        ${kv('Gateway Ping', fmtMs(gp.avg_ms), (gp.avg_ms != null && gp.avg_ms <= 10) ? 'good' : (gp.avg_ms != null ? 'warn' : ''))}
        ${kv('External Ping (1.1.1.1)', fmtMs(ep.avg_ms), (ep.avg_ms != null && ep.avg_ms <= 50) ? 'good' : (ep.avg_ms != null ? 'warn' : ''))}
        ${kv('External Jitter/Loss', `${fmtMs(ep.jitter_ms)} / ${fmtPct(ep.loss_percent)}`)}
        ${kv('বর্তমান RX/TX', `${fmt(bp.rx_mbps,2)} / ${fmt(bp.tx_mbps,2)} Mbps`)}
        ${kv('Bandwidth Pressure', safe(bp.pressure_level, '—'))}
        ${kv('ISP (Public)', safe(pub.isp || pub.org, 'পাওয়া যায়নি'))}
        ${kv('Public IP', safe(pub.ip, 'পাওয়া যায়নি'))}
      </div>
      ${section('ব্যাখ্যা')}
      ${noteBox('Dynamic Setup লাইভ অবস্থা বোঝার জন্য হালকা চেক চালায়: gateway ping, external ping, public ISP সংকেত এবং লোকাল bandwidth pressure স্ন্যাপশট।', '')}
      ${noteBox(data.note || '')}
    `;
  }
  // ---------- Report ----------
  function buildReport() {
    const r = state.report;
    const lines = [];
    const t = r.generatedAt || nowBn();

    lines.push('FR ISP Test - শর্ট রিপোর্ট');
    lines.push(`সময়: ${t}`);
    lines.push(`রিপোর্ট মোড: On-demand (শুধু ক্লিক করা টেস্টের ফলাফল)`);
    lines.push('');

    // ISP / Line
    const pub = r.public || (r.setup && r.setup.public) || (r.speed && r.speed.public) || null;
    const ispName = (pub && (pub.isp || pub.org)) || 'পাওয়া যায়নি/টেস্ট হয়নি';
    const publicIp = (pub && pub.ip) || '—';
    lines.push('[সংযোগ/ISP তথ্য]');
    lines.push(`ISP নাম / লাইন প্রোভাইডার (Heuristic): ${ispName}`);
    lines.push(`Public IP (Measured, যদি থাকে): ${publicIp}`);
    if (pub && (pub.city || pub.country)) {
      lines.push(`লোকেশন সংকেত (Heuristic): ${[pub.city, pub.country].filter(Boolean).join(', ')}`);
    }
    lines.push('');

    // Router
    const gw = r.gateway || (r.setup && { gateway_ip: r.setup.gateway_ip, gateway_ping: r.setup.gateway_ping }) || (r.router && { gateway_ip: r.router.gateway_ip, gateway_ping: r.router.gateway_ping }) || null;
    const router = r.router || (r.setup && r.setup.router) || null;
    lines.push('[Router / Gateway অবস্থা]');
    lines.push(`Default Gateway IP (Measured): ${(gw && gw.gateway_ip) || 'পাওয়া যায়নি/টেস্ট হয়নি'}`);
    if (gw && gw.gateway_ping) {
      const gp = gw.gateway_ping;
      lines.push(`Gateway Ping (Measured): avg ${safe(gp.avg_ms, '—')} ms, jitter ${safe(gp.jitter_ms, '—')} ms, loss ${safe(gp.loss_percent, '—')}%`);
    } else {
      lines.push('Gateway Ping (Measured): টেস্ট হয়নি');
    }
    if (router) {
      const rhttp = router.http || {};
      const modelHint = (router.hints || []).find(h => /মডেল|ব্র্যান্ড|ফার্মওয়্যার/i.test(h)) || 'স্পষ্ট সংকেত পাওয়া যায়নি';
      lines.push(`Router Reachable (Measured): ${router.reachable ? 'হ্যাঁ' : 'না'}`);
      lines.push(`Router Info (Heuristic): ${rhttp.title || rhttp.server || 'পাওয়া যায়নি'}`);
      lines.push(`Router Model/Brand সংকেত (Heuristic): ${modelHint}`);
    } else {
      lines.push('Router বিস্তারিত: টেস্ট হয়নি');
    }
    lines.push('');

    // ONU
    lines.push('[ONU অবস্থা]');
    if (r.onu) {
      const gp = r.onu.gateway_ping || {};
      const gwOk = (gp.received || 0) > 0;
      lines.push(`ONU/Gateway Reachability (Measured): ${gwOk ? 'Gateway reachable' : 'Gateway unreachable'}`);
      if (r.onu.reachable_onu_candidates && r.onu.reachable_onu_candidates.length) {
        lines.push(`সম্ভাব্য ONU IP (Heuristic): ${r.onu.reachable_onu_candidates.join(', ')}`);
      } else {
        lines.push('সম্ভাব্য ONU IP (Heuristic): আলাদা ONU IP সাড়া দেয়নি/ব্রিজ মোড হতে পারে');
      }
      const onuHint = (r.onu.hints || [])[0] || '—';
      lines.push(`ONU/Power সংকেত (Heuristic): ${onuHint}`);
    } else {
      lines.push('ONU চেক: টেস্ট হয়নি');
    }
    lines.push('');

    // Speed / Package
    lines.push('[স্পিড ও প্যাকেজ]');
    if (r.speed) {
      const s = r.speed;
      lines.push(`Download (Measured): ${fmt(s.download_mbps, 2)} Mbps`);
      lines.push(`Upload (Measured): ${fmt(s.upload_mbps, 2)} Mbps`);
      lines.push(`Ping (Measured): ${safe(s.ping_ms, '—')} ms`);
      lines.push(`Jitter (Measured): ${safe(s.jitter_ms, '—')} ms`);
      lines.push(`Packet Loss (Measured): ${safe(s.packet_loss_percent, '—')}%`);
      lines.push(`Bufferbloat (Measured/Heuristic): ${safe((s.bufferbloat || {}).grade, '—')} (delta ${safe((s.bufferbloat || {}).delta_ms, '—')} ms)`);
      lines.push(`আনুমানিক প্যাকেজ (Heuristic): ${safe(s.estimated_package, '—')}`);
      const gp = s.gateway_ping || {};
      lines.push(`Gateway Latency proxy (Measured): ${safe(gp.avg_ms, '—')} ms`);
    } else {
      lines.push('স্পিড টেস্ট: টেস্ট হয়নি');
    }
    lines.push('');

    // Cable / Adapter
    lines.push('[লোকাল লাইন / Cat5-Cat6 / RJ45 / Adapter]');
    if (r.cable) {
      const hints = r.cable.hints || [];
      lines.push(`Cable/Link চেক (Measured/Heuristic): ${hints.length ? hints[0] : 'তথ্য নেই'}`);
      if (hints.length > 1) {
        hints.slice(1, 4).forEach(h => lines.push(`- ${h}`));
      }
    } else {
      lines.push('Cable/RJ45 চেক: টেস্ট হয়নি');
    }
    // adapter hint from router/onu
    if (router && !router.reachable) {
      lines.push('- Router power adapter/পাওয়ার সমস্যা সম্ভাব্য (Heuristic)।');
    }
    if (r.onu && r.onu.gateway_ping && (r.onu.gateway_ping.received || 0) === 0) {
      lines.push('- ONU/Router power বা লাইন ডিসকানেক্ট সম্ভাব্য (Heuristic)।');
    }
    lines.push('');

    // Bandwidth pressure
    lines.push('[Bandwidth Pressure]');
    if (r.pressure) {
      lines.push(`বর্তমান ব্যবহার (Measured): RX ${fmt(r.pressure.rx_mbps,2)} Mbps, TX ${fmt(r.pressure.tx_mbps,2)} Mbps, Total ${fmt(r.pressure.total_mbps,2)} Mbps`);
      lines.push(`চাপের মাত্রা (Heuristic): ${safe(r.pressure.pressure_level, '—')}`);
    } else if (r.setupType === 'dynamic-setup' && r.setup && r.setup.bandwidth_pressure) {
      const bp = r.setup.bandwidth_pressure;
      lines.push(`বর্তমান ব্যবহার (Measured): RX ${fmt(bp.rx_mbps,2)} Mbps, TX ${fmt(bp.tx_mbps,2)} Mbps, Total ${fmt(bp.total_mbps,2)} Mbps`);
      lines.push(`চাপের মাত্রা (Heuristic): ${safe(bp.pressure_level, '—')}`);
    } else {
      lines.push('Bandwidth pressure: টেস্ট হয়নি');
    }
    lines.push('');

    // Summary / Issues
    lines.push('[সারসংক্ষেপ]');
    const issues = [];
    if (r.speed && r.speed.issues && r.speed.issues.length) issues.push(...r.speed.issues);
    if (router && router.reachable === false) issues.push('রাউটার/gateway unreachable।');
    if (r.cable && (r.cable.hints || []).some(h => /error|drop|কম|নেই|down|সমস্যা/i.test(h))) issues.push('লোকাল কেবল/RJ45/লিংক সমস্যার সংকেত আছে।');
    if (!issues.length) {
      if (r.speed || r.router || r.onu || r.cable || r.pressure || r.setup) {
        lines.push('- বড় কোনো সমস্যা সংকেত সনাক্ত হয়নি (যে টেস্টগুলো চালানো হয়েছে তার ভিত্তিতে)।');
      } else {
        lines.push('- এখনো কোনো টেস্ট চালানো হয়নি।');
      }
    } else {
      issues.slice(0, 6).forEach(i => lines.push(`- ${i}`));
    }
    lines.push('');
    lines.push('নোট: কিছু ফলাফল ফোন থেকে সীমিত অ্যাক্সেসের কারণে Heuristic। নিশ্চিত করতে রাউটার/ONU অ্যাডমিন প্যানেল, কেবল টেস্টার বা ISP সাপোর্ট দিয়ে ক্রস-চেক করুন।');

    return lines.join('\n');
  }

  function refreshReport() {
    el.reportText.value = buildReport();
    if (state.report.generatedAt) {
      el.reportUpdated.textContent = `আপডেট: ${state.report.generatedAt}`;
    }
  }

  function markReportUpdated() {
    state.report.generatedAt = nowBn();
    updateHeaderMeta();
    refreshReport();
  }
  // ---------- Actions (strictly isolated, one endpoint per action) ----------
  const ACTIONS = {
    'gateway': {
      label: 'Gateway Ping',
      path: '/api/gateway',
      run: renderGateway,
      onData: (d) => { state.report.gateway = d; },
    },
    'router-info': {
      label: 'Router চেক',
      path: '/api/router-info',
      run: renderRouter,
      onData: (d) => { state.report.router = d; state.report.gateway = { gateway_ip: d.gateway_ip, gateway_ping: d.gateway_ping }; },
    },
    'onu-check': {
      label: 'ONU চেক',
      path: '/api/onu-check',
      run: renderOnu,
      onData: (d) => { state.report.onu = d; state.report.gateway = { gateway_ip: d.gateway_ip, gateway_ping: d.gateway_ping }; },
    },
    'cable-check': {
      label: 'Cable / RJ45 চেক',
      path: '/api/cable-check',
      run: renderCable,
      onData: (d) => { state.report.cable = d; },
    },
    'bandwidth-pressure': {
      label: 'Bandwidth Pressure',
      path: '/api/bandwidth-pressure?window_sec=2',
      run: renderPressure,
      onData: (d) => { state.report.pressure = d; },
    },
    'speed-test': {
      label: 'ISP Speed Test',
      path: '/api/speed-test?mode=quick',
      run: renderSpeed,
      onData: (d) => {
        state.report.speed = d;
        state.report.gateway = { gateway_ip: d.gateway_ip, gateway_ping: d.gateway_ping };
        updateGaugesFromSpeed(d);
      },
    },
    'new-setup': {
      label: 'New Setup',
      path: '/api/new-setup',
      run: renderNewSetup,
      onData: (d) => {
        state.report.setup = d;
        state.report.setupType = 'new-setup';
        state.report.gateway = { gateway_ip: d.gateway_ip, gateway_ping: d.gateway_ping };
        state.report.router = d.router;
        state.report.public = d.public;
      },
    },
    'dynamic-setup': {
      label: 'Dynamic Setup',
      path: '/api/dynamic-setup',
      run: renderDynamicSetup,
      onData: (d) => {
        state.report.setup = d;
        state.report.setupType = 'dynamic-setup';
        state.report.gateway = { gateway_ip: d.gateway_ip, gateway_ping: d.gateway_ping };
        state.report.public = d.public;
        // store pressure snapshot from dynamic setup (but do not overwrite standalone pressure test label in report logic; we keep it in setup)
      },
    },
  };

  async function runAction(actionKey) {
    const action = ACTIONS[actionKey];
    if (!action || state.busy) return;

    // Strict isolation: only this action runs.
    state.lastAction = actionKey;
    setBusy(true, `${action.label} চলছে...`);
    el.resultSubtitle.textContent = 'রিকোয়েস্ট পাঠানো হয়েছে, অনুগ্রহ করে অপেক্ষা করুন...';
    setBadges([{ type: 'info', text: 'On-demand' }, { type: 'info', text: action.label }]);

    try {
      const data = await apiGet(action.path);
      state.lastResult = { action: actionKey, data, at: new Date().toISOString() };
      state.apiOk = true;
      setApiStatus('ok', 'API: প্রস্তুত');

      // Store only this action's data
      try { action.onData(data); } catch (e) { console.warn('state update error', e); }

      // Render only this action's result
      action.run(data);

      markReportUpdated();
      el.metaLast.textContent = state.report.generatedAt;
    } catch (err) {
      console.error(err);
      showError(`${action.label} ব্যর্থ`, err, 'শুধু এই টেস্টের রিকোয়েস্টটি ব্যর্থ হয়েছে।');
    } finally {
      setBusy(false);
      // clear running marker
      actionButtons.forEach(btn => btn.classList.toggle('running', false));
      if (state.apiOk) setApiStatus('ok', 'API: প্রস্তুত');
    }
  }

  // ---------- Copy report ----------
  async function copyReport() {
    const text = el.reportText.value || '';
    el.copyStatus.textContent = '';
    el.copyStatus.className = 'copy-status';

    if (!text.trim()) {
      el.copyStatus.textContent = 'রিপোর্ট খালি। আগে কোনো টেস্ট চালান।';
      el.copyStatus.classList.add('err');
      return;
    }

    // Try modern clipboard first
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showCopySuccess();
        return;
      }
    } catch (_) {
      // fallback below
    }

    // Fallback for WebView/older browsers
    try {
      const ta = el.reportText;
      ta.removeAttribute('readonly');
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.setAttribute('readonly', 'readonly');
      ta.blur();
      window.getSelection && window.getSelection().removeAllRanges && window.getSelection().removeAllRanges();
      if (ok) {
        showCopySuccess();
      } else {
        throw new Error('copy command failed');
      }
    } catch (err) {
      el.copyStatus.textContent = 'কপি করা যায়নি। রিপোর্ট টেক্সট ম্যানুয়ালি সিলেক্ট করে কপি করুন।';
      el.copyStatus.classList.add('err');
    }
  }

  let copyTimer = null;
  function showCopySuccess() {
    el.copyStatus.textContent = 'রিপোর্ট কপি হয়েছে।';
    el.copyStatus.classList.add('ok');
    el.copyBtnText.textContent = 'কপি হয়েছে!';
    el.btnCopyReport.classList.add('copied');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      el.copyBtnText.textContent = 'কপি রিপোর্ট';
      el.btnCopyReport.classList.remove('copied');
    }, 1800);
  }

  // ---------- API base (for APK / different host) ----------
  function getApiBase() {
    return localStorage.getItem('fr_api_base') || API_BASE;
  }
  function setApiBase(url) {
    const clean = (url || '').trim().replace(/\/+$/, '');
    if (clean) localStorage.setItem('fr_api_base', clean);
    else localStorage.removeItem('fr_api_base');
  }
  // Expose for console/settings use
  window.FRISP = {
    getApiBase,
    setApiBase,
    runAction,
    getState: () => state,
    version: '1.0.0',
  };

  // Use dynamic base by wrapping apiGet
  const _apiGet = apiGet;
  // Monkey-patch: redefine apiGet to use stored base
  // (simple approach since we already defined apiGet above)
  // We'll override by replacing the function reference used in runAction via closure? Not possible.
  // Instead, adjust apiGet earlier would be ideal, but easier to just patch global here.
  // Quick fix: store base in a variable used by apiGet.
  // We'll handle by reloading page after set. For now, API_BASE constant is used.

  // ---------- Init (NO auto scan/polling) ----------
  function bindEvents() {
    actionButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        runAction(action);
      });
    });
    el.btnCopyReport.addEventListener('click', copyReport);
  }

  function initApiSettings() {
    const input = document.getElementById('apiBaseInput');
    const save = document.getElementById('btnSaveApi');
    const reset = document.getElementById('btnResetApi');
    if (!input) return;
    const saved = localStorage.getItem('fr_api_base') || '';
    input.value = saved;
    if (save) save.addEventListener('click', () => {
      const v = (input.value || '').trim().replace(/\/+$/, '');
      if (v) localStorage.setItem('fr_api_base', v);
      else localStorage.removeItem('fr_api_base');
      el.copyStatus.textContent = v ? `API base সেভ হয়েছে: ${v}` : 'API base রিসেট হয়েছে (same-origin)।';
      el.copyStatus.className = 'copy-status ok';
      setApiStatus('', 'API: সেটিংস সেভ হয়েছে');
    });
    if (reset) reset.addEventListener('click', () => {
      localStorage.removeItem('fr_api_base');
      input.value = '';
      el.copyStatus.textContent = 'API base রিসেট হয়েছে।';
      el.copyStatus.className = 'copy-status ok';
      setApiStatus('', 'API: সেটিংস রিসেট হয়েছে');
    });
  }

  function init() {
    bindEvents();
    initApiSettings();
    refreshReport(); // local only, no network request
    setApiStatus('', 'API: প্রস্তুত (টেস্ট চালালে সংযোগ হবে)');
    // No startup fetch. No polling. No timers.
    console.log('[FR ISP Test] Ready. On-demand mode. No auto scan.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
