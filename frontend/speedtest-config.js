/*
 * FR ISP Test - Speed Test settings + endpoint resolution
 * Keeps user preferences in localStorage; never sends them anywhere.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'fr_speedtest_settings_v1';

  const DEFAULTS = {
    mode: 'auto',              // auto | cloudflare | github | self-hosted | custom
    streams: 4,                // 4-6 parallel download streams
    durationSec: 8,            // download test duration
    pingSamples: 12,           // 10-15 sequential RTT samples
    apiBase: '',               // self-hosted backend, e.g. http://127.0.0.1:8000
    localUrl: '',              // optional CORS-enabled local/BDIX large file for routing comparison
    custom: {
      label: '',
      pingUrl: '',
      downloadUrl: '',
      uploadUrl: '',
    },
  };

  function sanitize(raw) {
    const s = Object.assign({}, DEFAULTS, raw || {});
    s.mode = ['auto', 'cloudflare', 'github', 'self-hosted', 'custom'].indexOf(s.mode) >= 0 ? s.mode : 'auto';
    s.streams = Math.min(6, Math.max(4, Number(s.streams) || 4));
    s.durationSec = Math.min(15, Math.max(4, Number(s.durationSec) || 8));
    s.pingSamples = Math.min(15, Math.max(8, Number(s.pingSamples) || 12));
    s.apiBase = String(s.apiBase || '').trim().replace(/\/+$/, '');
    s.localUrl = String(s.localUrl || '').trim();
    s.custom = Object.assign({}, DEFAULTS.custom, raw && raw.custom ? raw.custom : {});
    ['label', 'pingUrl', 'downloadUrl', 'uploadUrl'].forEach(function (k) {
      s.custom[k] = String(s.custom[k] || '').trim();
    });
    return s;
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return sanitize(JSON.parse(raw));
    } catch (_) { /* ignore corrupt storage */ }
    // Fallback: reuse the main app's API base if configured.
    let apiBase = '';
    try { apiBase = localStorage.getItem('fr_api_base') || ''; } catch (_) {}
    return sanitize({ apiBase: apiBase });
  }

  function saveSettings(settings) {
    const clean = sanitize(settings);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  function resolveApiBase(settings) {
    let base = String((settings && settings.apiBase) || '').trim();
    if (!base) {
      try { base = localStorage.getItem('fr_api_base') || ''; } catch (_) {}
    }
    base = base.trim().replace(/\/+$/, '');
    if (!base && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
      // If the page is served by the FastAPI backend, same-origin /api/st/* works.
      base = location.origin;
    }
    return base;
  }

  function buildEndpoints(settings) {
    const FT = root.FRSpeedTest;
    if (!FT) return [];
    const s = sanitize(settings || loadSettings());
    const builtins = FT.builtinEndpoints();
    const cf = builtins.filter(function (e) { return e.id === 'cloudflare'; });
    const gh = builtins.filter(function (e) { return e.id === 'github-fastly'; });
    const apiBase = resolveApiBase(s);
    const local = apiBase ? FT.selfHostedEndpoint(apiBase) : null;
    const customUrl = s.custom.downloadUrl;
    const custom = customUrl ? FT.customEndpoint({
      label: s.custom.label || 'Custom endpoint',
      pingUrl: s.custom.pingUrl,
      downloadUrl: customUrl,
      downloadBytesParam: s.custom.downloadBytesParam,
      uploadUrl: s.custom.uploadUrl,
    }) : null;

    if (s.mode === 'cloudflare') return cf;
    if (s.mode === 'github') return gh;
    if (s.mode === 'self-hosted') return local ? [local] : [];
    if (s.mode === 'custom') return custom ? [custom] : [];
    // auto: primary + download fallback + optional self-hosted/custom fallback
    const list = cf.concat(gh);
    if (local) list.push(local);
    if (custom) list.push(custom);
    return list;
  }

  root.FRSpeedTestConfig = {
    STORAGE_KEY: STORAGE_KEY,
    DEFAULTS: DEFAULTS,
    sanitize: sanitize,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    resolveApiBase: resolveApiBase,
    buildEndpoints: buildEndpoints,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
