/**
 * FR ISP Test — all-in-one on-demand UI controller
 * ------------------------------------------------------------
 * Strictly on-demand:
 *  - No auto scan or network request on startup.
 *  - Start / Full Refresh runs the international speed test, then optional
 *    local/BDIX baseline + gateway/ISP probes when configured.
 *  - Stop aborts every active request via AbortController.
 *
 * Measured vs Inferred is always kept explicit. Browser/WebView cannot
 * measure ONU optical power, charger voltage or PPPoE state.
 */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const FT = window.FRSpeedTest;
  const FC = window.FRSpeedTestConfig;
  const FD = window.FRDiagnostics;

  // ---------------------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------------------
  const el = {
    brandLogoWrap: $('brandLogoWrap'),
    brandLogo: $('brandLogo'),
    brandLogoFallback: $('brandLogoFallback'),
    btnLogoPick: $('btnLogoPick'),
    logoFile: $('logoFile'),

    statusPill: $('statusPill'),
    statusDot: $('statusDot'),
    statusText: $('statusText'),

    chipEndpoint: $('chipEndpoint'),
    chipEdge: $('chipEdge'),
    chipRoute: $('chipRoute'),

    gaugeStage: $('gaugeStage'),
    gaugeArc: $('gaugeArc'),
    gaugeTicks: $('gaugeTicks'),
    phaseLabel: $('phaseLabel'),
    liveValue: $('liveValue'),
    liveUnit: $('liveUnit'),
    liveSub: $('liveSub'),

    btnStart: $('btnStart'),
    btnStop: $('btnStop'),
    progressLabel: $('progressLabel'),
    elapsedLabel: $('elapsedLabel'),
    progressBar: $('progressBar'),

    stepPing: $('stepPing'),
    stepDownload: $('stepDownload'),
    stepUpload: $('stepUpload'),

    statPingCard: $('statPingCard'),
    statPing: $('statPing'),
    statPingSub: $('statPingSub'),
    statJitterCard: $('statJitterCard'),
    statJitter: $('statJitter'),
    statLossCard: $('statLossCard'),
    statLoss: $('statLoss'),
    statDlCard: $('statDlCard'),
    statDl: $('statDl'),
    statDlSub: $('statDlSub'),
    statUlCard: $('statUlCard'),
    statUl: $('statUl'),
    statUlSub: $('statUlSub'),
    statBloatCard: $('statBloatCard'),
    statBloat: $('statBloat'),
    statBloatSub: $('statBloatSub'),

    packageCard: $('packageCard'),
    pkgInput: $('pkgInput'),
    pkgFill: $('pkgFill'),
    pkgMeasured: $('pkgMeasured'),
    pkgLossText: $('pkgLossText'),
    lossFill: $('lossFill'),
    pkgVerdict: $('pkgVerdict'),

    resultBody: $('resultBody'),
    resultNote: $('resultNote'),
    errorList: $('errorList'),

    diagList: $('diagList'),

    settingsDetails: $('settingsDetails'),
    setMode: $('setMode'),
    apiBaseRow: $('apiBaseRow'),
    setApiBase: $('setApiBase'),
    customRows: $('customRows'),
    setCustomLabel: $('setCustomLabel'),
    setCustomPing: $('setCustomPing'),
    setCustomDownload: $('setCustomDownload'),
    setCustomUpload: $('setCustomUpload'),
    setLocalUrl: $('setLocalUrl'),
    setStreams: $('setStreams'),
    setDuration: $('setDuration'),
    setPingSamples: $('setPingSamples'),
    btnSaveSettings: $('btnSaveSettings'),
    settingsStatus: $('settingsStatus'),

    summaryTitle: $('summaryTitle'),
    verdictBadge: $('verdictBadge'),
    btnEditIsp: $('btnEditIsp'),
    sumIsp: $('sumIsp'),
    sumDl: $('sumDl'),
    sumUl: $('sumUl'),
    sumPingLoss: $('sumPingLoss'),
    ispEditor: $('ispEditor'),
    ispOverrideInput: $('ispOverrideInput'),
    btnSaveIsp: $('btnSaveIsp'),
    btnClearIsp: $('btnClearIsp'),
    verdictLine: $('verdictLine'),
    btnCopy: $('btnCopy'),
    btnRefresh: $('btnRefresh'),
    reportText: $('reportText'),
    footer: document.querySelector('.footer'),
  };

  const ISP_KEY = 'fr_isp_override_v1';
  const PACKAGE_KEY = 'fr_package_mbps_v1';

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    settings: null,
    busy: false,
    phase: 'idle', // idle | speed | aux
    result: null,
    server: null,
    diagnostics: [],
    packageCheck: null,
    verdict: { ok: false, state: 'idle', text: 'টেস্টের জন্য Start চাপুন' },
    localBaseline: null,
    localHop: null,
    publicInfo: null,
    ispOverride: '',
    linkEvents: { offlineCount: 0, reconnectCount: 0 },
    tester: null,
    auxCtrl: null,
    runToken: 0,
    gaugeScale: 100,
    gaugeUnit: 'Mbps',
    gaugeMaxSeen: 0,
    pingRtts: [],
    toastTimer: null,
  };

  // ---------------------------------------------------------------------------
  // Tiny helpers
  // ---------------------------------------------------------------------------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function num(v) {
    const n = Number(v);
    return v !== null && v !== '' && Number.isFinite(n) ? n : null;
  }

  function fmt(v, digits = 2) {
    const n = num(v);
    if (n === null) return '—';
    return n.toFixed(digits);
  }

  function fmtCompact(v, digits = 1) {
    const n = num(v);
    if (n === null) return '—';
    return n.toFixed(digits).replace(/\.0+$/, '');
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function safeStoreGet(key) {
    try { return localStorage.getItem(key) || ''; } catch (_) { return ''; }
  }

  function safeStoreSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
  }

  function safeStoreRemove(key) {
    try { localStorage.removeItem(key); } catch (_) {}
  }

  function nowBn() {
    try {
      return new Date().toLocaleString('bn-BD', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: true,
      });
    } catch (_) {
      return new Date().toLocaleString();
    }
  }

  function toast(message, kind = 'ok') {
    const t = $('toast');
    if (!t) return;
    t.textContent = message;
    t.classList.toggle('bad', kind === 'bad');
    t.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function emitAgent(type, data) {
    try {
      window.dispatchEvent(new CustomEvent('fr-isp-agent', {
        detail: Object.assign({ type }, data || {}),
      }));
    } catch (_) { /* agent is optional */ }
  }

  function setStatus(kind, text) {
    if (!el.statusPill) return;
    el.statusPill.classList.remove('busy', 'ok', 'bad', 'offline');
    if (kind) el.statusPill.classList.add(kind);
    if (el.statusText) el.statusText.textContent = text;
  }

  function setBusyUI(busy, label) {
    state.busy = !!busy;
    el.btnStart.disabled = !!busy;
    el.btnRefresh.disabled = !!busy;
    if (el.btnCopy) el.btnCopy.disabled = !!busy || !state.result;
    el.btnStop.disabled = !busy;
    el.gaugeStage.classList.toggle('testing', !!busy);
    if (busy) {
      state.verdict = { ok: false, state: 'busy', text: label || 'টেস্ট চলছে…' };
      renderSummaryVerdictOnly();
    }
  }

  function setProgress(pct, label, elapsedMs) {
    el.progressBar.style.width = `${clamp(pct * 100, 0, 100).toFixed(1)}%`;
    if (label) el.progressLabel.textContent = label;
    if (elapsedMs !== undefined && elapsedMs !== null) {
      el.elapsedLabel.textContent = `${(elapsedMs / 1000).toFixed(1)}s`;
    }
  }

  function setStep(stepEl, cls) {
    if (!stepEl) return;
    stepEl.classList.remove('active', 'done', 'err');
    if (cls) stepEl.classList.add(cls);
  }

  // ---------------------------------------------------------------------------
  // Gauge
  // ---------------------------------------------------------------------------
  const NICE_SCALES = [10, 20, 25, 50, 100, 200, 250, 500, 750, 1000, 2000, 2500, 5000, 10000];
  const TICK_COUNT = 5;

  function tickPosition(f) {
    const deg = 150 + 240 * f;
    const rad = (deg * Math.PI) / 180;
    return { x: 160 + 104 * Math.cos(rad), y: 160 + 104 * Math.sin(rad) };
  }

  function initGaugeTicks() {
    if (!el.gaugeTicks) return;
    el.gaugeTicks.innerHTML = '';
    for (let i = 0; i < TICK_COUNT; i++) {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const f = i / (TICK_COUNT - 1);
      const pos = tickPosition(f);
      text.setAttribute('x', pos.x.toFixed(1));
      text.setAttribute('y', pos.y.toFixed(1));
      text.setAttribute('data-f', String(f));
      el.gaugeTicks.appendChild(text);
    }
    updateGaugeTicks(200, 'ms');
  }

  function tickLabel(value) {
    if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
    if (value >= 100) return String(Math.round(value));
    return fmtCompact(value, 1);
  }

  function updateGaugeTicks(scale, unit) {
    if (!el.gaugeTicks) return;
    const texts = el.gaugeTicks.querySelectorAll('text');
    texts.forEach((node) => {
      const f = Number(node.getAttribute('data-f'));
      node.textContent = tickLabel(scale * f);
    });
    if (el.liveSub) {
      const scaleText = `scale 0–${tickLabel(scale)} ${unit}`;
      el.liveSub.dataset.scale = scaleText;
    }
  }

  function niceScaleFor(value) {
    const v = Math.max(0, Number(value) || 0);
    for (let i = 0; i < NICE_SCALES.length; i++) {
      if (v <= NICE_SCALES[i]) return NICE_SCALES[i];
    }
    return Math.ceil(v / 1000) * 1000;
  }

  function resetGaugePhase(unit, initialScale) {
    state.gaugeUnit = unit;
    state.gaugeMaxSeen = 0;
    state.gaugeScale = initialScale || (unit === 'ms' ? 200 : 100);
    updateGaugeTicks(state.gaugeScale, unit);
  }

  function setGauge(opts) {
    const phase = opts.phase || 'READY';
    const value = num(opts.value);
    const unit = opts.unit || state.gaugeUnit;

    if (unit !== state.gaugeUnit) resetGaugePhase(unit);
    if (value !== null && value > state.gaugeMaxSeen) {
      state.gaugeMaxSeen = value;
      const nextScale = niceScaleFor(state.gaugeMaxSeen);
      if (nextScale !== state.gaugeScale) {
        state.gaugeScale = nextScale;
        updateGaugeTicks(state.gaugeScale, unit);
      }
    }

    const pct = value === null ? 0 : clamp((value / Math.max(state.gaugeScale, 0.001)) * 100, 0, 100);
    if (el.gaugeArc) {
      el.gaugeArc.style.strokeDashoffset = String(100 - pct);
    }
    if (el.phaseLabel) el.phaseLabel.textContent = phase;
    if (el.liveValue) {
      if (value === null) el.liveValue.textContent = opts.emptyText || '0.00';
      else if (unit === 'ms') el.liveValue.textContent = value < 100 ? value.toFixed(1) : String(Math.round(value));
      else el.liveValue.textContent = value >= 1000 ? value.toFixed(1) : value.toFixed(2);
    }
    if (el.liveUnit) el.liveUnit.textContent = unit;
    if (el.liveSub && opts.sub !== undefined) {
      const scaleText = `scale 0–${tickLabel(state.gaugeScale)} ${unit}`;
      el.liveSub.textContent = opts.sub ? `${opts.sub} • ${scaleText}` : scaleText;
    }
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  function populateForm(settings) {
    const s = FC.sanitize(settings || {});
    el.setMode.value = s.mode;
    el.setApiBase.value = s.apiBase || '';
    el.setCustomLabel.value = s.custom.label || '';
    el.setCustomPing.value = s.custom.pingUrl || '';
    el.setCustomDownload.value = s.custom.downloadUrl || '';
    el.setCustomUpload.value = s.custom.uploadUrl || '';
    if (el.setLocalUrl) el.setLocalUrl.value = s.localUrl || '';
    if (el.setStreams) el.setStreams.value = String(s.streams);
    if (el.setDuration) el.setDuration.value = String(s.durationSec);
    if (el.setPingSamples) el.setPingSamples.value = String(s.pingSamples);
    syncConditionalRows();
  }

  function readForm() {
    return {
      mode: el.setMode.value,
      apiBase: (el.setApiBase.value || '').trim(),
      streams: Number(el.setStreams.value),
      durationSec: Number(el.setDuration.value),
      pingSamples: Number(el.setPingSamples.value),
      localUrl: (el.setLocalUrl ? el.setLocalUrl.value : '').trim(),
      custom: {
        label: (el.setCustomLabel.value || '').trim(),
        pingUrl: (el.setCustomPing.value || '').trim(),
        downloadUrl: (el.setCustomDownload.value || '').trim(),
        uploadUrl: (el.setCustomUpload.value || '').trim(),
      },
    };
  }

  function syncConditionalRows() {
    const mode = el.setMode.value;
    if (el.apiBaseRow) el.apiBaseRow.hidden = !(mode === 'self-hosted' || mode === 'auto');
    if (el.customRows) el.customRows.hidden = mode !== 'custom';
  }

  function initSettings() {
    state.settings = FC.loadSettings();
    populateForm(state.settings);

    el.setMode.addEventListener('change', () => {
      syncConditionalRows();
      updateIdleChips();
    });

    el.btnSaveSettings.addEventListener('click', () => {
      state.settings = FC.saveSettings(readForm());
      populateForm(state.settings);
      el.settingsStatus.textContent = 'সেটিংস সেভ হয়েছে ✓';
      toast('সেটিংস সেভ হয়েছে');
      updateIdleChips();
    });

    [el.setApiBase, el.setCustomDownload, el.setLocalUrl].forEach((node) => {
      if (node) node.addEventListener('change', updateIdleChips);
    });
  }

  function updateIdleChips() {
    if (state.busy || state.result) return;
    const mode = el.setMode.value;
    const labels = {
      auto: 'Auto — Cloudflare APAC',
      cloudflare: 'Cloudflare APAC anycast',
      github: 'GitHub Raw fallback',
      'self-hosted': 'Self-hosted FastAPI',
      custom: 'Custom endpoint',
    };
    el.chipEndpoint.textContent = `Endpoint: ${labels[mode] || labels.auto}`;
    el.chipEdge.textContent = 'Edge: —';
    el.chipRoute.textContent = 'Route: International';
    el.chipRoute.classList.remove('warn');
  }

  function initPackageInput() {
    const saved = safeStoreGet(PACKAGE_KEY);
    if (saved && num(saved) !== null && Number(saved) > 0) el.pkgInput.value = saved;
    el.pkgInput.addEventListener('input', () => {
      const v = num(el.pkgInput.value);
      if (v !== null && v > 0) safeStoreSet(PACKAGE_KEY, String(v));
      else safeStoreRemove(PACKAGE_KEY);
      if (state.result) recomputeAnalysis();
    });
    el.pkgInput.addEventListener('blur', () => {
      const v = num(el.pkgInput.value);
      if (v !== null && v > 0) el.pkgInput.value = String(v);
      else el.pkgInput.value = '';
    });
  }

  // ---------------------------------------------------------------------------
  // Brand logo
  // ---------------------------------------------------------------------------
  async function initBrand() {
    const els = {
      img: el.brandLogo,
      fallback: el.brandLogoFallback,
      wrap: el.brandLogoWrap,
    };
    try {
      if (typeof window.loadBrandLogo === 'function') await window.loadBrandLogo(els);
    } catch (e) {
      console.warn('[FR ISP Test] logo load failed', e);
    }
    if (el.btnLogoPick && el.logoFile) {
      el.btnLogoPick.addEventListener('click', () => el.logoFile.click());
      if (window.FRBrand && typeof window.FRBrand.setupLogoPicker === 'function') {
        window.FRBrand.setupLogoPicker(el.logoFile, els, (msg, kind) => toast(msg, kind === 'bad' ? 'bad' : 'ok'));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // ISP override
  // ---------------------------------------------------------------------------
  function loadIspOverride() {
    state.ispOverride = safeStoreGet(ISP_KEY).trim();
    if (el.ispOverrideInput) el.ispOverrideInput.value = state.ispOverride;
  }

  function formatPublicIsp(info) {
    if (!info || !info.ok) return '';
    const parts = [];
    if (info.isp) parts.push(String(info.isp).trim());
    if (info.asn) {
      const asn = String(info.asn).trim();
      const already = parts.join(' ').toUpperCase().includes(asn.toUpperCase());
      if (!already) parts.push(asn);
    }
    if (parts.length) return parts.join(' / ');
    if (info.ip) return info.ip;
    return '';
  }

  function currentIspName() {
    if (state.ispOverride) return state.ispOverride;
    const fromPublic = formatPublicIsp(state.publicInfo);
    if (fromPublic) return fromPublic;
    if (state.server) {
      const parts = [state.server.provider, state.server.colo].filter(Boolean);
      if (parts.length) return parts.join(' • ');
    }
    return '—';
  }

  function initIspEditor() {
    loadIspOverride();
    el.btnEditIsp.addEventListener('click', () => {
      el.ispEditor.hidden = !el.ispEditor.hidden;
      if (!el.ispEditor.hidden) {
        el.ispOverrideInput.value = state.ispOverride;
        el.ispOverrideInput.focus();
      }
    });
    el.btnSaveIsp.addEventListener('click', () => {
      const v = (el.ispOverrideInput.value || '').trim().slice(0, 80);
      state.ispOverride = v;
      if (v) safeStoreSet(ISP_KEY, v);
      else safeStoreRemove(ISP_KEY);
      el.ispEditor.hidden = true;
      renderIspAndReport();
      toast(v ? 'ISP নাম সেভ হয়েছে' : 'Auto ISP lookup ব্যবহার হবে');
    });
    el.btnClearIsp.addEventListener('click', () => {
      state.ispOverride = '';
      safeStoreRemove(ISP_KEY);
      el.ispOverrideInput.value = '';
      el.ispEditor.hidden = true;
      renderIspAndReport();
      toast('Auto ISP lookup ব্যবহার হবে');
    });
    el.ispOverrideInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.btnSaveIsp.click();
      }
    });
  }

  function renderIspAndReport() {
    if (el.sumIsp) el.sumIsp.textContent = currentIspName();
    renderReport();
  }

  // ---------------------------------------------------------------------------
  // Network hints + link event tracking
  // ---------------------------------------------------------------------------
  function netInfoSnapshot() {
    try {
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return {};
      return {
        effectiveType: c.effectiveType || null,
        rtt: c.rtt !== undefined ? c.rtt : null,
        saveData: !!c.saveData,
      };
    } catch (_) {
      return {};
    }
  }

  function onOffline() {
    if (state.phase !== 'speed') return;
    state.linkEvents.offlineCount += 1;
  }

  function onOnline() {
    if (state.phase !== 'speed') return;
    if (state.linkEvents.offlineCount > 0) state.linkEvents.reconnectCount += 1;
  }

  function attachLinkListeners() {
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
  }

  function detachLinkListeners() {
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
  }

  // ---------------------------------------------------------------------------
  // Rendering — live / final speed
  // ---------------------------------------------------------------------------
  function resetRunUI() {
    state.result = null;
    state.server = null;
    state.diagnostics = [];
    state.packageCheck = null;
    state.localBaseline = null;
    state.localHop = null;
    state.publicInfo = null;
    state.linkEvents = { offlineCount: 0, reconnectCount: 0 };
    state.pingRtts = [];

    el.btnCopy.disabled = true;
    el.reportText.hidden = true;
    el.reportText.value = '';

    el.chipEndpoint.textContent = 'Endpoint: resolving…';
    el.chipEdge.textContent = 'Edge: —';
    el.chipRoute.textContent = 'Route: International';
    el.chipRoute.classList.remove('warn');

    el.stepPing.classList.remove('active', 'done', 'err');
    el.stepDownload.classList.remove('active', 'done', 'err');
    el.stepUpload.classList.remove('active', 'done', 'err');

    [
      [el.statPingCard, el.statPing, '—', el.statPingSub, 'min — ms'],
      [el.statJitterCard, el.statJitter, '—', null, null],
      [el.statLossCard, el.statLoss, '—', null, null],
      [el.statDlCard, el.statDl, '—', el.statDlSub, 'steady-state'],
      [el.statUlCard, el.statUl, '—', el.statUlSub, 'adaptive'],
      [el.statBloatCard, el.statBloat, '—', el.statBloatSub, 'idle → loaded'],
    ].forEach(([card, valueEl, val, subEl, sub]) => {
      valueEl.textContent = val;
      if (subEl && sub !== null) subEl.textContent = sub;
      if (card) card.classList.remove('good', 'warn', 'bad');
    });

    el.elapsedLabel.textContent = '0.0s';
    setProgress(0, 'প্রস্তুত হচ্ছে…', 0);
    resetGaugePhase('Mbps', 100);
    setGauge({ phase: 'READY', value: 0, unit: 'Mbps', sub: 'Start চাপলে টেস্ট শুরু হবে' });

    el.resultBody.innerHTML = '<p class="muted-note">টেস্ট চলছে — ফলাফল শেষে এখানে দেখাবে।</p>';
    el.resultNote.textContent = 'ফলাফল আন্তর্জাতিক রাউটিং ধরে মাপা হবে — BDIX/লোকাল ক্যাশ বা ISP-হোয়াইটলিস্টেড CDN স্পিড নয়।';
    el.resultNote.classList.remove('warn');
    el.errorList.hidden = true;
    el.errorList.innerHTML = '';
    el.diagList.innerHTML = '<p class="muted-note">টেস্ট শেষ হলে ৪টি logical check এখানে দেখাবে।</p>';
    renderPackageCheck();
  }

  function updateStatCard(card, valueEl, text, subEl, sub, cls) {
    if (valueEl) valueEl.textContent = text;
    if (subEl && sub !== undefined) subEl.textContent = sub;
    if (card) {
      card.classList.remove('good', 'warn', 'bad');
      if (cls) card.classList.add(cls);
    }
  }

  function computeBloat(result) {
    const ping = result && result.ping;
    const idle = num(ping && ping.avgMs);
    if (idle === null) return null;
    const candidates = [
      num(result.download && result.download.loadedPingMs),
      num(result.upload && result.upload.loadedPingMs),
    ].filter((v) => v !== null);
    if (!candidates.length) return null;
    const loaded = Math.max.apply(null, candidates);
    const delta = Math.max(0, loaded - idle);
    let grade = 'A';
    if (delta > 120) grade = 'F';
    else if (delta > 60) grade = 'D';
    else if (delta > 30) grade = 'C';
    else if (delta > 15) grade = 'B';
    return { idle, loaded, delta, grade };
  }

  function handleEngineEvent(evt) {
    if (!evt) return;

    if (evt.type === 'start') {
      const ep = (evt.endpoints && evt.endpoints[0]) || null;
      if (ep) el.chipEndpoint.textContent = `Endpoint: ${ep.label}`;
      return;
    }

    if (evt.type === 'phase') {
      const phase = evt.phase;
      if (evt.status === 'fallback') {
        setProgress(
          phase === 'download' ? 0.18 : 0.68,
          `${phase === 'download' ? 'Download' : 'Upload'} fallback: ${evt.endpoint || evt.endpointId}`,
          undefined
        );
        if (phase === 'download') el.chipEndpoint.textContent = `Endpoint: ${evt.endpoint || evt.endpointId}`;
        return;
      }
      if (evt.status !== 'start') return;

      if (phase === 'ping') {
        setStep(el.stepPing, 'active');
        setStep(el.stepDownload, '');
        setStep(el.stepUpload, '');
        resetGaugePhase('ms', 200);
        setGauge({ phase: 'PING', value: 0, unit: 'ms', emptyText: '—', sub: 'warm-up + measured samples' });
        setProgress(0.02, 'Ping / Jitter / Loss মাপা হচ্ছে…', 0);
        emitAgent('agent-progress', { phase: 'ping', label: 'Measuring ping, jitter and loss…' });
      } else if (phase === 'download') {
        setStep(el.stepPing, 'done');
        setStep(el.stepDownload, 'active');
        setStep(el.stepUpload, '');
        resetGaugePhase('Mbps', 100);
        setGauge({ phase: 'DOWNLOAD', value: 0, unit: 'Mbps', sub: `${evt.streams || 'multi'} stream download` });
        setProgress(0.15, 'Download শুরু হচ্ছে…', 0);
        emitAgent('agent-progress', { phase: 'download', label: 'Measuring multi-stream download speed…' });
      } else if (phase === 'upload') {
        setStep(el.stepPing, 'done');
        setStep(el.stepDownload, 'done');
        setStep(el.stepUpload, 'active');
        resetGaugePhase('Mbps', 100);
        setGauge({ phase: 'UPLOAD', value: 0, unit: 'Mbps', sub: 'calibration + adaptive upload' });
        setProgress(0.66, 'Upload calibration চলছে…', 0);
        emitAgent('agent-progress', { phase: 'upload', label: 'Measuring adaptive upload speed…' });
      }
      return;
    }

    if (evt.type === 'server' && evt.server) {
      state.server = evt.server;
      updateServerChips(evt.server);
      const edge = [evt.server.colo, evt.server.city].filter(Boolean).join(' • ');
      emitAgent('agent-progress', { phase: 'ping', label: `Connected edge: ${edge || evt.server.provider || 'international'}` });
      return;
    }

    if (evt.type === 'ping') {
      const rtt = num(evt.rtt);
      if (rtt !== null) state.pingRtts.push(rtt);
      const arr = state.pingRtts;
      const avg = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
      const min = arr.length ? Math.min.apply(null, arr) : null;
      const max = arr.length ? Math.max.apply(null, arr) : null;
      let jitter = null;
      if (arr.length >= 2) {
        let sum = 0;
        for (let i = 1; i < arr.length; i++) sum += Math.abs(arr[i] - arr[i - 1]);
        jitter = sum / (arr.length - 1);
      }
      const loss = num(evt.lossPercent);
      updateStatCard(el.statPingCard, el.statPing, rtt !== null ? fmt(avg, 1) : '—',
        el.statPingSub,
        arr.length ? `min ${fmt(min, 1)} • max ${fmt(max, 1)} ms` : 'waiting for sample',
        rtt !== null && avg !== null && avg > 150 ? 'warn' : (arr.length ? 'good' : null));
      updateStatCard(el.statJitterCard, el.statJitter, fmt(jitter, 1), null, null,
        jitter !== null && jitter >= 30 ? 'warn' : (arr.length >= 3 ? 'good' : null));
      updateStatCard(el.statLossCard, el.statLoss, fmt(loss, 1), null, null,
        loss !== null && loss >= 2 ? 'bad' : (loss !== null && loss >= 1 ? 'warn' : (loss !== null ? 'good' : null)));
      const frac = evt.total ? evt.index / evt.total : 0;
      setProgress(0.02 + 0.13 * clamp(frac, 0, 1),
        rtt !== null
          ? `Ping sample ${evt.index}/${evt.total} — ${fmt(rtt, 1)} ms`
          : `Ping sample ${evt.index}/${evt.total} — failed`,
        undefined);
      if (rtt !== null) {
        setGauge({ phase: 'PING', value: rtt, unit: 'ms',
          sub: `sample ${evt.index}/${evt.total} • avg ${fmt(avg, 1)} ms` });
      } else {
        setGauge({ phase: 'PING', value: null, unit: 'ms', emptyText: '—', sub: 'request failed / timeout' });
      }
      return;
    }

    if (evt.type === 'download') {
      const mbps = num(evt.mbps);
      const duration = Math.max(1, num(evt.durationMs) || 8000);
      const elapsed = Math.max(0, num(evt.elapsedMs) || 0);
      if (evt.done) {
        updateStatCard(el.statDlCard, el.statDl, fmt(mbps, 2), el.statDlSub,
          `peak ${fmt(evt.peakMbps, 2)} Mbps`, 'good');
        setProgress(0.66, 'Download সম্পন্ন — Upload শুরু হচ্ছে…', elapsed);
        setGauge({ phase: 'DOWNLOAD', value: mbps, unit: 'Mbps', sub: `steady-state ${fmt(mbps, 2)} Mbps` });
        emitAgent('agent-progress', { phase: 'upload', label: 'Download done — starting upload test…' });
      } else {
        updateStatCard(el.statDlCard, el.statDl, fmt(mbps, 2), el.statDlSub,
          evt.warmup ? 'warm-up (excluded)' : 'live steady window', null);
        setProgress(0.15 + 0.50 * clamp(elapsed / duration, 0, 1),
          evt.warmup
            ? 'Download warm-up / connection fill…'
            : `Download চলছে… ${Math.max(0, (duration - elapsed) / 1000).toFixed(1)}s বাকি`,
          elapsed);
        setGauge({ phase: evt.warmup ? 'WARM-UP' : 'DOWNLOAD', value: mbps, unit: 'Mbps',
          sub: evt.warmup ? 'warm-up excluded from average' : 'multi-stream live throughput' });
      }
      return;
    }

    if (evt.type === 'upload') {
      const mbps = num(evt.mbps);
      if (evt.state === 'calibrate') {
        updateStatCard(el.statUlCard, el.statUl, fmt(mbps, 2), el.statUlSub, 'calibration (discarded)', null);
        setProgress(0.66 + 0.03 * clamp((num(evt.elapsedMs) || 0) / 3000, 0, 1),
          'Upload calibration / warm-up…', num(evt.elapsedMs) || 0);
        setGauge({ phase: 'UPLOAD CAL', value: mbps, unit: 'Mbps', sub: 'calibration sample — discarded' });
        return;
      }
      if (evt.done) {
        updateStatCard(el.statUlCard, el.statUl, fmt(mbps, 2), el.statUlSub,
          `cal ${fmt(evt.warmupMbps, 2)} Mbps`, 'good');
        setProgress(1, 'Upload সম্পন্ন', undefined);
        setGauge({ phase: 'UPLOAD', value: mbps, unit: 'Mbps', sub: `measured ${fmt(mbps, 2)} Mbps` });
        return;
      }
      const ratio = evt.totalBytes ? clamp((evt.bytes || 0) / evt.totalBytes, 0, 1) : 0;
      updateStatCard(el.statUlCard, el.statUl, fmt(mbps, 2), el.statUlSub,
        evt.streams ? `${evt.streams} stream adaptive` : 'measuring', null);
      setProgress(0.69 + 0.29 * ratio,
        `Upload চলছে… ${fmt(evt.bytes ? evt.bytes / 1e6 : 0, 1)} MB${evt.totalBytes ? ' / ' + fmt(evt.totalBytes / 1e6, 1) + ' MB' : ''}`,
        evt.elapsedMs);
      setGauge({ phase: 'UPLOAD', value: mbps, unit: 'Mbps', sub: 'adaptive upload in progress' });
    }
  }

  function updateServerChips(server) {
    if (!server) return;
    const provider = server.provider || 'International edge';
    el.chipEndpoint.textContent = `Endpoint: ${provider}`;
    const place = [server.city, server.countryName || server.country].filter(Boolean).join(', ');
    el.chipEdge.textContent = `Edge: ${server.colo ? server.colo : '—'}${place ? ' • ' + place : ''}`;
    const preferredMiss = !!(server.colo && server.preferredColoHit === false);
    el.chipRoute.textContent = preferredMiss
      ? `Route: International via ${server.colo} (non-SIN edge)`
      : 'Route: International';
    el.chipRoute.classList.toggle('warn', preferredMiss);
  }

  function finalizeSpeedUI(result) {
    state.result = result;
    state.server = result.server || state.server;
    if (state.server) updateServerChips(state.server);

    const ping = result.ping || null;
    const dl = result.download || null;
    const ul = result.upload || null;

    if (ping && ping.ok !== false) {
      updateStatCard(el.statPingCard, el.statPing, fmt(ping.avgMs, 1), el.statPingSub,
        `min ${fmt(ping.minMs, 1)} • max ${fmt(ping.maxMs, 1)} ms`,
        ping.avgMs !== null && ping.avgMs > 150 ? 'warn' : 'good');
      updateStatCard(el.statJitterCard, el.statJitter, fmt(ping.jitterMs, 1), null, null,
        ping.jitterMs !== null && ping.jitterMs >= 30 ? 'warn' : 'good');
      updateStatCard(el.statLossCard, el.statLoss, fmt(ping.lossPercent, 1), null, null,
        ping.lossPercent !== null && ping.lossPercent >= 2 ? 'bad'
          : (ping.lossPercent !== null && ping.lossPercent >= 1 ? 'warn' : 'good'));
    } else {
      updateStatCard(el.statPingCard, el.statPing, '—', el.statPingSub, 'ping failed', 'bad');
      updateStatCard(el.statJitterCard, el.statJitter, '—', null, null, null);
      updateStatCard(el.statLossCard, el.statLoss, '—', null, null, null);
    }

    if (dl) {
      updateStatCard(el.statDlCard, el.statDl, fmt(dl.mbps, 2), el.statDlSub,
        `peak ${fmt(dl.peakMbps, 2)} • avg ${fmt(dl.overallMbps, 2)} Mbps`, 'good');
    } else {
      updateStatCard(el.statDlCard, el.statDl, '—', el.statDlSub, 'not measured', null);
    }

    if (ul) {
      updateStatCard(el.statUlCard, el.statUl, fmt(ul.mbps, 2), el.statUlSub,
        `${ul.streams || 0} stream • cal ${fmt(ul.warmupMbps, 2)} Mbps`, 'good');
    } else {
      updateStatCard(el.statUlCard, el.statUl, '—', el.statUlSub,
        result.phases && result.phases.upload && result.phases.upload.unsupported ? 'endpoint upload সাপোর্ট করে না' : 'not measured', null);
    }

    const bloat = computeBloat(result);
    if (bloat) {
      updateStatCard(el.statBloatCard, el.statBloat, `+${fmtCompact(bloat.delta, 1)}`, el.statBloatSub,
        `grade ${bloat.grade} • ${fmtCompact(bloat.idle, 1)} → ${fmtCompact(bloat.loaded, 1)} ms`,
        bloat.delta > 60 ? 'bad' : (bloat.delta > 30 ? 'warn' : 'good'));
    } else {
      updateStatCard(el.statBloatCard, el.statBloat, '—', el.statBloatSub, 'loaded probe unavailable', null);
    }

    const phases = result.phases || {};
    const pingOk = !!(phases.ping && phases.ping.ok);
    const dlOk = !!(phases.download && phases.download.ok);
    const ulPhase = phases.upload || {};
    const ulOk = !!ulPhase.ok;

    if (result.aborted) {
      setStep(el.stepPing, 'err');
      setStep(el.stepDownload, 'err');
      setStep(el.stepUpload, 'err');
    } else {
      setStep(el.stepPing, pingOk ? 'done' : 'err');
      setStep(el.stepDownload, !pingOk || phases.download && phases.download.skipped ? '' : (dlOk ? 'done' : 'err'));
      setStep(el.stepUpload, ulPhase.skipped || ulPhase.unsupported ? '' : (ulOk ? 'done' : 'err'));
    }

    setProgress(1, result.aborted ? 'টেস্ট বাতিল হয়েছে' : (result.ok ? 'টেস্ট সম্পন্ন' : 'টেস্ট শেষ — সমস্যা পাওয়া গেছে'), result.durationMs);
    el.elapsedLabel.textContent = `${((result.durationMs || 0) / 1000).toFixed(1)}s`;

    if (dl) {
      resetGaugePhase('Mbps', 100);
      setGauge({ phase: result.aborted ? 'STOPPED' : 'RESULT', value: dl.mbps, unit: 'Mbps', sub: `steady download ${fmt(dl.mbps, 2)} Mbps` });
    } else if (ping && ping.avgMs !== null) {
      resetGaugePhase('ms', 200);
      setGauge({ phase: result.aborted ? 'STOPPED' : 'RESULT', value: ping.avgMs, unit: 'ms', sub: `ping avg ${fmt(ping.avgMs, 1)} ms` });
    } else {
      setGauge({ phase: result.aborted ? 'STOPPED' : 'FAILED', value: 0, unit: 'Mbps', emptyText: '—', sub: 'no measured throughput' });
    }

    renderResultBody(result);
    renderErrors(result);
  }

  function phaseSummary(result) {
    const phases = (result && result.phases) || {};
    const items = [];
    if (phases.ping) items.push(`Ping ${phases.ping.ok ? '✓' : '✗'}`);
    if (phases.download) items.push(`Download ${phases.download.ok ? '✓' : '✗'}`);
    if (phases.upload) {
      if (phases.upload.unsupported) items.push('Upload — endpoint সাপোর্ট করে না');
      else if (phases.upload.skipped) items.push('Upload — চালানো হয়নি');
      else items.push(`Upload ${phases.upload.ok ? '✓' : '✗'}`);
    }
    return items;
  }

  function renderResultBody(result) {
    const server = result.server || null;
    const ping = result.ping || null;
    const dl = result.download || null;
    const ul = result.upload || null;
    const bloat = computeBloat(result);
    const local = state.localBaseline;
    const rows = [];

    if (server) {
      rows.push(['Server / Edge', esc(server.label || server.provider || '—')]);
      const place = [server.city, server.countryName || server.country].filter(Boolean).join(', ');
      rows.push(['PoP', `${esc(server.colo || '—')}${place ? ' • ' + esc(place) : ''}${server.preferredColoHit === false ? ' (preferred SIN hit নয়)' : ''}`]);
      rows.push(['Route', server.isApac === false ? 'International (APAC-এর বাইরে)' : 'International (APAC edge)']);
    }
    if (ping) {
      rows.push(['Ping', `${fmt(ping.avgMs, 1)} ms avg <small>(min ${fmt(ping.minMs, 1)} / max ${fmt(ping.maxMs, 1)})</small>`]);
      rows.push(['Jitter / Loss', `${fmt(ping.jitterMs, 1)} ms / ${fmt(ping.lossPercent, 1)}% <small>(${ping.received || 0}/${ping.sent || 0} received)</small>`]);
    }
    if (dl) {
      rows.push(['Download', `${fmt(dl.mbps, 2)} Mbps steady <small>(peak ${fmt(dl.peakMbps, 2)}, overall ${fmt(dl.overallMbps, 2)})</small>`]);
      rows.push(['Download data', `${fmt(dl.bytes / 1e6, 1)} MB <small>(${dl.streams || '—'} streams, warm-up বাদ)</small>`]);
    }
    if (ul) {
      rows.push(['Upload', `${fmt(ul.mbps, 2)} Mbps <small>(${ul.streams || '—'} stream, ${fmt(ul.seconds, 1)}s)</small>`]);
    } else if (result.phases && result.phases.upload && result.phases.upload.unsupported) {
      rows.push(['Upload', 'এই endpoint-এ upload সাপোর্ট নেই (download-only mode)']);
    }
    if (bloat) {
      rows.push(['Bufferbloat', `+${fmtCompact(bloat.delta, 1)} ms <small>(grade ${bloat.grade}: idle ${fmtCompact(bloat.idle, 1)} → loaded ${fmtCompact(bloat.loaded, 1)} ms)</small>`]);
    } else {
      rows.push(['Bufferbloat', 'loaded latency probe unavailable']);
    }
    if (local) {
      if (local.ok) {
        rows.push(['Local / BDIX baseline', `${fmt(local.mbps, 2)} Mbps <small>(single-stream ${fmt(local.seconds, 1)}s probe)</small>`]);
      } else if (local.aborted) {
        rows.push(['Local / BDIX baseline', 'বাতিল হয়েছে']);
      } else {
        rows.push(['Local / BDIX baseline', `available নয়${local.errors && local.errors[0] ? ' — ' + esc(local.errors[0].message || local.errors[0].code) : ''}`]);
      }
    } else if (state.settings && state.settings.localUrl) {
      rows.push(['Local / BDIX baseline', 'মাপা হয়নি']);
    }
    if (state.localHop) {
      const lh = state.localHop;
      rows.push(['Gateway hop', `${esc(lh.gatewayIp || '—')} • reachable ${lh.gatewayReachable ? 'হ্যাঁ' : 'না'} • avg ${fmt(lh.avgMs, 1)} ms, loss ${fmt(lh.lossPercent, 1)}%`]);
    }

    const phaseList = phaseSummary(result);
    if (phaseList.length) {
      rows.push(['Phases', esc(phaseList.join(' • '))]);
    }

    el.resultBody.innerHTML = `
      <div class="kv-grid">${rows.map(([k, v]) => `
        <div class="kv"><span>${esc(k)}</span><strong>${v}</strong></div>`).join('')}
      </div>
      <div class="note${server && server.preferredColoHit === false ? ' warn' : ''}" id="inlineNote">${esc(result.noteBn || result.note || '')}</div>
    `;
    if (result.noteBn) el.resultNote.textContent = result.noteBn;
  }

  function renderErrors(result) {
    const errors = (result && result.errors) || [];
    const seen = new Set();
    const filtered = [];
    errors.forEach((e) => {
      if (!e) return;
      if (e.code === 'UPLOAD_UNSUPPORTED') return;
      if (e.code === 'ABORTED') return;
      const key = `${e.phase || ''}|${e.code || ''}|${e.message || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      filtered.push(e);
    });
    if (result && result.aborted) {
      filtered.unshift({ phase: 'test', code: 'ABORTED', message: 'ব্যবহারকারী Stop চাপায় টেস্ট বাতিল হয়েছে।' });
    }
    if (!filtered.length) {
      el.errorList.hidden = true;
      el.errorList.innerHTML = '';
      return;
    }
    el.errorList.hidden = false;
    el.errorList.innerHTML = filtered.slice(0, 6).map((e) => `
      <div class="error-item">
        <b>${esc(e.phase || 'error')}${e.endpointId ? ' • ' + esc(e.endpointId) : ''}</b>
        ${esc(e.message || e.code || 'failed')}${e.code ? ` <code>${esc(e.code)}</code>` : ''}
      </div>`).join('');
  }

  // ---------------------------------------------------------------------------
  // Auxiliary on-demand probes (after the international test finishes)
  // ---------------------------------------------------------------------------
  async function fetchPublicInfo(apiBase, signal) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const onParent = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) onParent();
      else signal.addEventListener('abort', onParent, { once: true });
    }
    const attempt = async (url, headers) => {
      const res = await fetch(url, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: ctrl.signal, headers: headers || {} });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const org = data.isp || data.org || '';
      let asn = data.asn || data.as_number || '';
      if (!asn && typeof org === 'string') {
        const m = org.match(/^AS\d+/i);
        if (m) asn = m[0];
      }
      return {
        ok: true,
        ip: data.ip || data.query || null,
        isp: org || null,
        asn: asn || null,
        city: data.city || null,
        country: data.country_name || data.country || null,
        source: url,
      };
    };
    try {
      if (apiBase) {
        try { return await attempt(apiBase + '/api/public-ip'); } catch (_) {}
      }
      try { return await attempt('https://ipapi.co/json/'); } catch (_) {}
      try { return await attempt('https://ipinfo.io/json'); } catch (_) {}
      return null;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParent);
    }
  }

  async function fetchLocalHop(apiBase, signal) {
    if (!apiBase) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const onParent = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) onParent();
      else signal.addEventListener('abort', onParent, { once: true });
    }
    try {
      const res = await fetch(apiBase + '/api/gateway', {
        method: 'GET', cache: 'no-store', credentials: 'omit', signal: ctrl.signal, headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.gateway_ip) return null;
      const p = data.gateway_ping || {};
      const received = num(p.received) || 0;
      return {
        ok: true,
        gatewayIp: data.gateway_ip,
        gatewayReachable: received > 0,
        avgMs: num(p.avg_ms),
        minMs: num(p.min_ms),
        maxMs: num(p.max_ms),
        jitterMs: num(p.jitter_ms),
        lossPercent: num(p.loss_percent),
        received,
        sent: num(p.sent),
      };
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParent);
    }
  }

  async function runLocalProbe(url, signal) {
    if (!url || !FT || typeof FT.probeLocalDownload !== 'function') return null;
    try {
      return await FT.probeLocalDownload(url, {
        durationMs: 3000,
        warmupMs: 500,
        timeoutMs: 12000,
        maxBytes: 80 * 1000 * 1000,
        signal: signal,
      }, (p) => {
        const elapsed = num(p.elapsedMs) || 0;
        setProgress(0.90 + 0.08 * clamp(elapsed / 3000, 0, 1),
          `Local / BDIX baseline probe চলছে… ${fmt(p.mbps, 1)} Mbps`, elapsed);
      });
    } catch (e) {
      return {
        ok: false,
        mbps: 0,
        errors: [{ code: e && e.code ? e.code : 'LOCAL_PROBE_FAILED', message: e && e.message ? e.message : String(e) }],
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Diagnostics / summary / report
  // ---------------------------------------------------------------------------
  function ispLivePlaceholder() {
    if (state.ispOverride) return state.ispOverride;
    return '—';
  }

  function recomputeAnalysis() {
    const result = state.result;
    if (!result) {
      renderPackageCheck();
      return;
    }
    const packageMbps = num(el.pkgInput.value);
    const input = {
      ping: result.ping || {},
      download: result.download || null,
      upload: result.upload || null,
      server: result.server || null,
      phases: result.phases || {},
      errors: result.errors || [],
      linkEvents: state.linkEvents,
      localHop: state.localHop || null,
      localBaselineMbps: state.localBaseline && state.localBaseline.ok ? state.localBaseline.mbps : null,
      packageMbps: packageMbps !== null && packageMbps > 0 ? packageMbps : null,
      netInfo: netInfoSnapshot(),
      localHour: new Date().getHours(),
    };
    try {
      state.diagnostics = FD.runAll(input);
      state.packageCheck = FD.evaluatePackageAndLoss(input);
      state.verdict = FD.buildVerdict(result, state.diagnostics, state.packageCheck);
    } catch (e) {
      console.error('[FR ISP Test] diagnostics failed', e);
      state.diagnostics = [];
      state.packageCheck = null;
      state.verdict = { ok: false, state: result.ok ? 'ok' : 'bad', text: result.ok ? 'টেস্ট সম্পন্ন' : 'টেস্টে সমস্যা আছে' };
    }
    renderDiagnostics();
    renderPackageCheck();
    renderSummary();
    renderReport();
  }

  function renderDiagnostics() {
    if (!state.diagnostics.length) {
      el.diagList.innerHTML = '<p class="muted-note">এই টেস্টে logical diagnostics তৈরি হয়নি।</p>';
      return;
    }
    el.diagList.innerHTML = state.diagnostics.map((d) => {
      const ev = (d.evidence || []).map((line) => `<li>${esc(line)}</li>`).join('');
      return `
        <div class="diag-item ${esc(d.severity || 'ok')}">
          <div class="diag-head">
            <span class="diag-title">${esc(d.title)}</span>
            <span class="diag-badge">${esc(d.label || d.severity || '')}</span>
          </div>
          <p class="diag-summary">${esc(d.summary || '')}</p>
          ${ev ? `<span class="diag-label">Measured evidence / limits</span><ul class="diag-evidence">${ev}</ul>` : ''}
        </div>`;
    }).join('');
  }

  function renderPackageCheck() {
    const result = state.result;
    const dl = result && result.download;
    const ping = result && result.ping;
    const pkg = num(el.pkgInput.value);
    const pc = state.packageCheck || FD.evaluatePackageAndLoss({
      download: dl || null,
      ping: ping || null,
      packageMbps: pkg !== null && pkg > 0 ? pkg : null,
    });

    el.pkgFill.style.width = `${clamp(num(pc.fillPct) || 0, 0, 100)}%`;
    el.lossFill.style.width = `${clamp(num(pc.lossFillPct) || 0, 0, 100)}%`;
    el.packageCard.dataset.severity = pc.severity || 'info';

    const dlMbps = dl ? num(dl.mbps) : null;
    const loss = ping ? num(ping.lossPercent) : null;
    const pkgNum = pkg !== null && pkg > 0 ? pkg : null;
    el.pkgMeasured.textContent =
      `Download ${dlMbps !== null ? fmt(dlMbps, 2) + ' Mbps' : '—'} • Package ${pkgNum !== null ? fmtCompact(pkgNum, 1) + ' Mbps' : '—'}` +
      (pc.ratioPct !== null && pc.ratioPct !== undefined ? ` (${pc.ratioPct}%)` : '');
    el.pkgLossText.textContent = `Loss ${loss !== null ? fmt(loss, 1) + '%' : '—'}`;
    el.pkgVerdict.textContent = [pc.headline, pc.detail].filter(Boolean).join(' • ');
    el.pkgVerdict.className = `pkg-verdict ${pc.severity || 'info'}`;
  }

  function renderSummaryVerdictOnly() {
    const v = state.verdict || { state: 'idle', text: 'টেস্টের জন্য Start চাপুন' };
    const map = {
      idle: { cls: 'idle', badge: 'অপেক্ষমাণ' },
      busy: { cls: 'busy', badge: 'চলছে' },
      ok: { cls: 'ok', badge: 'ঠিক আছে' },
      bad: { cls: 'bad', badge: 'সমস্যা' },
    };
    const meta = map[v.state] || map.idle;
    el.verdictBadge.className = `tag status-tag ${meta.cls}`;
    el.verdictBadge.textContent = meta.badge;
    el.verdictLine.className = `verdict-line ${meta.cls}`;
    el.verdictLine.textContent = v.text || '';
  }

  function renderSummary() {
    const result = state.result;
    const ping = result && result.ping;
    const dl = result && result.download;
    const ul = result && result.upload;

    el.sumIsp.textContent = currentIspName();
    el.sumDl.textContent = dl ? `${fmt(dl.mbps, 2)} Mbps` : '—';
    el.sumUl.textContent = ul ? `${fmt(ul.mbps, 2)} Mbps` : '—';
    el.sumPingLoss.textContent = ping
      ? `${fmt(ping.avgMs, 1)} ms / ${fmt(ping.lossPercent, 1)}%`
      : '—';

    if (!result) {
      state.verdict = { ok: false, state: state.busy ? 'busy' : 'idle', text: state.busy ? 'টেস্ট চলছে…' : 'টেস্টের জন্য Start চাপুন' };
    }
    renderSummaryVerdictOnly();
  }

  function buildReport() {
    const result = state.result;
    if (!result) {
      return 'FR ISP Test — এখনো কোনো টেস্ট চালানো হয়নি।\nStart Test চাপলে অন-ডিমান্ড টেস্ট শুরু হবে।';
    }
    const lines = [];
    const server = result.server;
    const ping = result.ping;
    const dl = result.download;
    const ul = result.upload;
    const bloat = computeBloat(result);
    const local = state.localBaseline;
    const pc = state.packageCheck;

    lines.push('FR ISP Test — সংক্ষিপ্ত রিপোর্ট');
    lines.push(`সময়: ${nowBn()}`);
    lines.push(`ISP / ASN: ${currentIspName()}`);
    if (state.publicInfo && state.publicInfo.ip) {
      lines.push(`Public IP: ${state.publicInfo.ip}${state.publicInfo.city ? ' • ' + state.publicInfo.city : ''}${state.publicInfo.country ? ', ' + state.publicInfo.country : ''}`);
    }
    lines.push('');

    lines.push('[আন্তর্জাতিক স্পিড — Measured]');
    if (server) {
      const place = [server.city, server.countryName || server.country].filter(Boolean).join(', ');
      lines.push(`Server / Edge: ${server.label || server.provider || '—'}${place ? ' (' + place + ')' : ''}`);
      lines.push(`Route: International${server.preferredColoHit === false ? ' • preferred SIN/APAC edge hit নয়' : ''}`);
    }
    if (ping) {
      lines.push(`Ping (avg): ${fmt(ping.avgMs, 1)} ms (min ${fmt(ping.minMs, 1)}, max ${fmt(ping.maxMs, 1)})`);
      lines.push(`Jitter: ${fmt(ping.jitterMs, 1)} ms • Loss: ${fmt(ping.lossPercent, 1)}% (${ping.received || 0}/${ping.sent || 0} received)`);
    }
    if (dl) {
      lines.push(`Download: ${fmt(dl.mbps, 2)} Mbps steady-state (peak ${fmt(dl.peakMbps, 2)}, overall ${fmt(dl.overallMbps, 2)}, ${fmt(dl.bytes / 1e6, 1)} MB, ${dl.streams || '—'} streams)`);
    } else {
      lines.push('Download: মাপা যায়নি');
    }
    if (ul) {
      lines.push(`Upload: ${fmt(ul.mbps, 2)} Mbps (${ul.streams || '—'} stream adaptive)`);
    } else {
      lines.push('Upload: এই endpoint-এ মাপা যায়নি');
    }
    if (bloat) {
      lines.push(`Bufferbloat: +${fmtCompact(bloat.delta, 1)} ms (grade ${bloat.grade}; idle ${fmtCompact(bloat.idle, 1)} → loaded ${fmtCompact(bloat.loaded, 1)} ms)`);
    } else {
      lines.push('Bufferbloat: loaded-latency probe পাওয়া যায়নি');
    }
    if (local && local.ok) {
      lines.push(`Local / BDIX baseline: ${fmt(local.mbps, 2)} Mbps (single-stream ~${fmt(local.seconds, 1)}s probe)`);
    } else if (state.settings && state.settings.localUrl) {
      lines.push('Local / BDIX baseline: unavailable');
    }
    if (state.localHop) {
      const lh = state.localHop;
      lines.push(`Gateway hop: ${lh.gatewayIp || '—'} — ${lh.gatewayReachable ? 'reachable' : 'unreachable'}, avg ${fmt(lh.avgMs, 1)} ms, jitter ${fmt(lh.jitterMs, 1)} ms, loss ${fmt(lh.lossPercent, 1)}%`);
    } else {
      lines.push('Gateway hop: মাপা হয়নি (FastAPI backend/diagnostics probe ছাড়া)');
    }
    lines.push('');

    lines.push('[প্যাকেজ / লস তুলনা]');
    const pkg = num(el.pkgInput.value);
    if (pc) {
      lines.push(pc.headline + (pc.detail ? ` — ${pc.detail}` : ''));
      if (pkg !== null && pkg > 0 && dl) {
        lines.push(`Package: ${fmtCompact(pkg, 1)} Mbps • Measured download: ${fmt(dl.mbps, 2)} Mbps${pc.ratioPct !== null ? ` (${pc.ratioPct}%)` : ''}`);
      }
    } else {
      lines.push('প্যাকেজ তথ্য দেওয়া হয়নি');
    }
    lines.push('');

    lines.push('[Logical Diagnostics — Measured + Inferred]');
    (state.diagnostics || []).forEach((d) => {
      lines.push(`- ${d.title} [${d.label || d.severity}]: ${d.summary}`);
    });
    const errors = (result.errors || []).filter((e) => e && e.code !== 'UPLOAD_UNSUPPORTED' && e.code !== 'ABORTED');
    if (errors.length) {
      lines.push('');
      lines.push('[Errors / Limits]');
      errors.slice(0, 5).forEach((e) => lines.push(`- ${e.phase || 'error'}: ${e.message || e.code}${e.code ? ' (' + e.code + ')' : ''}`));
    }
    lines.push('');
    lines.push(`[সারসংক্ষেপ] ${state.verdict ? state.verdict.text : '—'}`);
    lines.push('');
    lines.push('নোট: Ping/throughput/loss/stability timing Measured; কারণ ও সম্ভাব্য Wi-Fi/cable/ONU/power সংকেত Inferred। ONU optical power, charger voltage ও PPPoE state browser/WebView থেকে মাপা যায় না। এই ফলাফল আন্তর্জাতিক রাউটিং ধরে — BDIX/local cache নয়।');
    return lines.join('\n');
  }

  function renderReport() {
    el.reportText.value = buildReport();
    if (el.btnCopy) el.btnCopy.disabled = state.busy || !state.result;
  }

  // ---------------------------------------------------------------------------
  // Copy report
  // ---------------------------------------------------------------------------
  async function copyReport() {
    if (!state.result) {
      toast('আগে Start Test চাপুন', 'bad');
      return false;
    }
    const text = buildReport();
    el.reportText.value = text;
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText && (window.isSecureContext || location.protocol === 'https:')) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) { ok = false; }
    if (!ok) {
      try {
        el.reportText.hidden = false;
        el.reportText.focus();
        el.reportText.select();
        el.reportText.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
      } catch (_) { ok = false; }
    }
    if (ok) {
      el.reportText.hidden = true;
      toast('রিপোর্ট কপি হয়েছে ✓');
      return true;
    }
    el.reportText.hidden = false;
    toast('রিপোর্ট দেখানো হয়েছে — ম্যানুয়ালি কপি করুন', 'bad');
    return false;
  }

  // ---------------------------------------------------------------------------
  // Stop
  // ---------------------------------------------------------------------------
  function stopTest() {
    if (!state.busy) return false;
    if (state.phase === 'speed' && state.tester) {
      try { state.tester.stop(); } catch (_) {}
      el.progressLabel.textContent = 'Stop চাপা হয়েছে — requests বাতিল হচ্ছে…';
      el.btnStop.disabled = true;
    } else if (state.phase === 'aux' && state.auxCtrl) {
      try { state.auxCtrl.abort(); } catch (_) {}
      el.progressLabel.textContent = 'অতিরিক্ত চেক বাতিল হচ্ছে…';
      el.btnStop.disabled = true;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Main run
  // ---------------------------------------------------------------------------
  async function startTest(isRefresh) {
    if (state.busy) return { started: false, reason: 'busy' };
    if (!FT || !FC || !FD) {
      toast('লাইব্রেরি লোড হয়নি — পেজ রিলোড করুন', 'bad');
      return { started: false, reason: 'libs' };
    }

    const settings = FC.loadSettings();
    state.settings = settings;
    populateForm(settings);

    const endpoints = FC.buildEndpoints(settings);
    if (!endpoints.length) {
      toast('কোনো endpoint নেই — Settings-এ mode/URL ঠিক করুন', 'bad');
      el.settingsDetails.open = true;
      return { started: false, reason: 'no-endpoints' };
    }

    const token = ++state.runToken;
    state.phase = 'speed';
    resetRunUI();
    setBusyUI(true, isRefresh ? 'Full Refresh চলছে…' : 'টেস্ট চলছে…');
    setStatus('busy', isRefresh ? 'Full Refresh চলছে…' : 'টেস্ট চলছে…');
    attachLinkListeners();
    emitAgent('agent-start', { refresh: !!isRefresh });

    const auxCtrl = new AbortController();
    state.auxCtrl = auxCtrl;

    const tester = FT.createSpeedTest({
      pingSamples: settings.pingSamples,
      downloadStreams: settings.streams,
      downloadDurationMs: settings.durationSec * 1000,
      endpoints: endpoints,
    });
    state.tester = tester;

    let result = null;
    try {
      result = await tester.run({}, (evt) => {
        if (token !== state.runToken) return;
        try { handleEngineEvent(evt); } catch (e) { console.warn('[FR ISP Test] event handler error', e); }
      });
    } catch (e) {
      console.error('[FR ISP Test] speed test failed', e);
      result = {
        ok: false,
        aborted: false,
        ping: null,
        download: null,
        upload: null,
        server: null,
        phases: {},
        errors: [{ phase: 'test', code: (e && e.code) || 'TEST_FAILED', message: (e && e.message) || String(e) }],
        durationMs: 0,
      };
    }
    if (token !== state.runToken) return { started: false, reason: 'superseded' };

    state.tester = null;

    if (result && result.aborted) {
      state.phase = 'idle';
      finalizeSpeedUI(result);
      state.verdict = { ok: false, state: 'bad', text: 'সমস্যা: টেস্ট সম্পূর্ণ হয়নি (বাতিল)' };
      state.diagnostics = [];
      state.packageCheck = FD.evaluatePackageAndLoss({
        download: result.download || null,
        ping: result.ping || null,
        packageMbps: num(el.pkgInput.value),
      });
      renderDiagnostics();
      renderPackageCheck();
      renderSummary();
      renderReport();
      setBusyUI(false);
      setStatus('bad', 'বাতিল হয়েছে');
      detachLinkListeners();
      state.auxCtrl = null;
      state.phase = 'idle';
      emitAgent('agent-done', { aborted: true, ok: false });
      return { started: true, aborted: true, snapshot: buildAgentSnapshot() };
    }

    finalizeSpeedUI(result);

    // Phase 2: optional on-demand auxiliary probes (local/BDIX, gateway hop, ISP/public IP).
    state.phase = 'aux';
    setStatus('busy', 'Local / gateway / ISP চেক চলছে…');
    setProgress(0.90, 'Local / gateway / ISP চেক চলছে…', result.durationMs);
    const apiBase = FC.resolveApiBase(settings);

    const localPromise = settings.localUrl
      ? runLocalProbe(settings.localUrl, auxCtrl.signal)
      : Promise.resolve(null);
    const hopPromise = fetchLocalHop(apiBase, auxCtrl.signal);
    const publicPromise = fetchPublicInfo(apiBase, auxCtrl.signal);

    const auxResults = await Promise.allSettled([localPromise, hopPromise, publicPromise]);
    if (token !== state.runToken) return { started: false, reason: 'superseded' };

    state.localBaseline = auxResults[0].status === 'fulfilled' ? auxResults[0].value : null;
    state.localHop = auxResults[1].status === 'fulfilled' ? auxResults[1].value : null;
    state.publicInfo = auxResults[2].status === 'fulfilled' ? auxResults[2].value : null;

    state.phase = 'idle';
    state.auxCtrl = null;
    detachLinkListeners();

    renderResultBody(result);
    recomputeAnalysis();

    if (auxCtrl.signal.aborted && !result.aborted) {
      toast('অতিরিক্ত চেক বাতিল হয়েছে — মূল স্পিড ফলাফল আছে');
    }

    setBusyUI(false);
    setStatus(result.ok ? 'ok' : 'bad', result.ok ? 'টেস্ট সম্পন্ন' : 'সমস্যা পাওয়া গেছে');
    toast(result.ok ? 'টেস্ট সম্পন্ন ✓' : 'টেস্ট শেষ — বিস্তারিত দেখুন', result.ok ? 'ok' : 'bad');
    emitAgent('agent-done', { aborted: false, ok: !!result.ok });
    return { started: true, aborted: false, snapshot: buildAgentSnapshot() };
  }

  // ---------------------------------------------------------------------------
  // FR Agent host bridge — on-device, on-demand only
  // ---------------------------------------------------------------------------
  function buildAgentSnapshot() {
    const result = state.result || null;
    const phases = (result && result.phases) || {};
    let settings = state.settings;
    if (!settings && FC && typeof FC.loadSettings === 'function') {
      try { settings = FC.loadSettings(); } catch (_) { settings = null; }
    }
    return {
      busy: !!state.busy,
      phase: state.phase,
      hasResult: !!result,
      result,
      server: state.server || (result && result.server) || null,
      ping: (result && result.ping) || null,
      download: (result && result.download) || null,
      upload: (result && result.upload) || null,
      uploadUnsupported: !!(phases.upload && phases.upload.unsupported),
      uploadSkipped: !!(phases.upload && phases.upload.skipped),
      bloat: result ? computeBloat(result) : null,
      localBaseline: state.localBaseline || null,
      localHop: state.localHop || null,
      publicInfo: state.publicInfo || null,
      packageMbps: num(el.pkgInput ? el.pkgInput.value : null),
      packageCheck: state.packageCheck || null,
      diagnostics: Array.isArray(state.diagnostics) ? state.diagnostics.slice() : [],
      verdict: state.verdict || null,
      isp: currentIspName(),
      settings: settings ? {
        mode: settings.mode,
        streams: settings.streams,
        durationSec: settings.durationSec,
        pingSamples: settings.pingSamples,
      } : null,
      reportAvailable: !!result,
    };
  }

  function agentSetPackage(mbps) {
    const n = num(mbps);
    if (n === null || n <= 0 || n > 100000) {
      return { ok: false, error: 'invalid-package' };
    }
    el.pkgInput.value = String(n);
    safeStoreSet(PACKAGE_KEY, String(n));
    if (state.result) recomputeAnalysis();
    else renderPackageCheck();
    return {
      ok: true,
      packageMbps: n,
      packageCheck: state.packageCheck || null,
    };
  }

  async function agentRunTest() {
    return startTest(false);
  }

  window.FRAgentHost = {
    version: 1,
    snapshot: buildAgentSnapshot,
    runTest: agentRunTest,
    stop: stopTest,
    setPackage: agentSetPackage,
    copyReport: copyReport,
    report: buildReport,
  };

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  function init() {
    if (!FT || !FC || !FD) {
      setStatus('bad', 'লাইব্রেরি লোড হয়নি');
      console.error('[FR ISP Test] Required libraries missing', { FT: !!FT, FC: !!FC, FD: !!FD });
      return;
    }

    initGaugeTicks();
    initSettings();
    initPackageInput();
    initIspEditor();
    initBrand();

    el.btnStart.addEventListener('click', () => startTest(false));
    el.btnStop.addEventListener('click', stopTest);
    el.btnCopy.addEventListener('click', copyReport);
    el.btnRefresh.addEventListener('click', () => startTest(true));

    updateIdleChips();
    renderPackageCheck();
    renderSummaryVerdictOnly();
    renderReport();

    setStatus('', 'প্রস্তুত');
    console.log('[FR ISP Test] Ready. On-demand only — no auto scan, no background polling.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
