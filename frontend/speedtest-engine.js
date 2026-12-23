/*
 * FR ISP Test - International Speed Test Engine
 * ------------------------------------------------------------
 * Dependency-free, on-demand network measurement module.
 * - Ping / jitter / request loss: sequential small requests (warmup discarded)
 * - Download: parallel streams (4-6), chunked binary, cache-busted, steady-state avg
 * - Upload: adaptive 2MB-25MB binary/FormData POST ramp-up, warmup discarded
 * - Cooperative cancellation through AbortController
 *
 * Works as a browser global (`window.FRSpeedTest`) and CommonJS module.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FRSpeedTest = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants / endpoint + PoP metadata
  // ---------------------------------------------------------------------------
  const MB = 1024 * 1024;

  const APAC_COUNTRIES = new Set([
    'SG', 'JP', 'HK', 'KR', 'TW', 'MY', 'TH', 'ID', 'PH', 'VN', 'AU', 'NZ',
    'IN', 'BD', 'LK', 'NP', 'PK', 'BN', 'KH', 'LA', 'MM', 'MN', 'CN', 'MO',
  ]);

  const APAC_PREFERRED_COLOS = ['SIN', 'HKG', 'NRT', 'KIX', 'TPE', 'ICN', 'KUL', 'BKK', 'CGK', 'MNL'];

  // Cloudflare IATA colo -> { city, country (ISO2), region }
  const COLO_INFO = {
    SIN: { city: 'Singapore', country: 'SG' },
    HKG: { city: 'Hong Kong', country: 'HK' },
    NRT: { city: 'Tokyo', country: 'JP' },
    KIX: { city: 'Osaka', country: 'JP' },
    TPE: { city: 'Taipei', country: 'TW' },
    ICN: { city: 'Seoul', country: 'KR' },
    KUL: { city: 'Kuala Lumpur', country: 'MY' },
    BKK: { city: 'Bangkok', country: 'TH' },
    CGK: { city: 'Jakarta', country: 'ID' },
    MNL: { city: 'Manila', country: 'PH' },
    SGN: { city: 'Ho Chi Minh City', country: 'VN' },
    HAN: { city: 'Hanoi', country: 'VN' },
    SYD: { city: 'Sydney', country: 'AU' },
    MEL: { city: 'Melbourne', country: 'AU' },
    PER: { city: 'Perth', country: 'AU' },
    BOM: { city: 'Mumbai', country: 'IN' },
    DEL: { city: 'New Delhi', country: 'IN' },
    MAA: { city: 'Chennai', country: 'IN' },
    BLR: { city: 'Bengaluru', country: 'IN' },
    CCU: { city: 'Kolkata', country: 'IN' },
    HYD: { city: 'Hyderabad', country: 'IN' },
    DAC: { city: 'Dhaka', country: 'BD' },
    CMB: { city: 'Colombo', country: 'LK' },
    KTM: { city: 'Kathmandu', country: 'NP' },
    ISB: { city: 'Islamabad', country: 'PK' },
    KHI: { city: 'Karachi', country: 'PK' },
    LHE: { city: 'Lahore', country: 'PK' },
    DXB: { city: 'Dubai', country: 'AE' },
    AUH: { city: 'Abu Dhabi', country: 'AE' },
    DOH: { city: 'Doha', country: 'QA' },
    RUH: { city: 'Riyadh', country: 'SA' },
    JED: { city: 'Jeddah', country: 'SA' },
    TLV: { city: 'Tel Aviv', country: 'IL' },
    IST: { city: 'Istanbul', country: 'TR' },
    CAI: { city: 'Cairo', country: 'EG' },
    JNB: { city: 'Johannesburg', country: 'ZA' },
    LOS: { city: 'Lagos', country: 'NG' },
    NBO: { city: 'Nairobi', country: 'KE' },
    LHR: { city: 'London', country: 'GB' },
    MAN: { city: 'Manchester', country: 'GB' },
    CDG: { city: 'Paris', country: 'FR' },
    FRA: { city: 'Frankfurt', country: 'DE' },
    AMS: { city: 'Amsterdam', country: 'NL' },
    MAD: { city: 'Madrid', country: 'ES' },
    BCN: { city: 'Barcelona', country: 'ES' },
    MXP: { city: 'Milan', country: 'IT' },
    ZRH: { city: 'Zurich', country: 'CH' },
    VIE: { city: 'Vienna', country: 'AT' },
    ARN: { city: 'Stockholm', country: 'SE' },
    OSL: { city: 'Oslo', country: 'NO' },
    HEL: { city: 'Helsinki', country: 'FI' },
    WAW: { city: 'Warsaw', country: 'PL' },
    PRG: { city: 'Prague', country: 'CZ' },
    BUD: { city: 'Budapest', country: 'HU' },
    SVO: { city: 'Moscow', country: 'RU' },
    DME: { city: 'Moscow', country: 'RU' },
    JFK: { city: 'New York', country: 'US' },
    EWR: { city: 'Newark', country: 'US' },
    LAX: { city: 'Los Angeles', country: 'US' },
    SFO: { city: 'San Francisco', country: 'US' },
    SEA: { city: 'Seattle', country: 'US' },
    ORD: { city: 'Chicago', country: 'US' },
    DFW: { city: 'Dallas', country: 'US' },
    ATL: { city: 'Atlanta', country: 'US' },
    MIA: { city: 'Miami', country: 'US' },
    IAD: { city: 'Washington', country: 'US' },
    YYZ: { city: 'Toronto', country: 'CA' },
    YVR: { city: 'Vancouver', country: 'CA' },
    GRU: { city: 'Sao Paulo', country: 'BR' },
    EZE: { city: 'Buenos Aires', country: 'AR' },
    SCL: { city: 'Santiago', country: 'CL' },
    BOG: { city: 'Bogota', country: 'CO' },
    LIM: { city: 'Lima', country: 'PE' },
    MEX: { city: 'Mexico City', country: 'MX' },
  };

  const COUNTRY_NAMES = {
    SG: 'Singapore', JP: 'Japan', HK: 'Hong Kong', KR: 'South Korea', TW: 'Taiwan',
    MY: 'Malaysia', TH: 'Thailand', ID: 'Indonesia', PH: 'Philippines', VN: 'Vietnam',
    AU: 'Australia', NZ: 'New Zealand', IN: 'India', BD: 'Bangladesh', LK: 'Sri Lanka',
    NP: 'Nepal', PK: 'Pakistan', AE: 'UAE', QA: 'Qatar', SA: 'Saudi Arabia',
    US: 'United States', GB: 'United Kingdom', DE: 'Germany', FR: 'France', NL: 'Netherlands',
  };

  // ---------------------------------------------------------------------------
  // Built-in endpoints (all CORS-enabled; cache-busted on every request)
  // ---------------------------------------------------------------------------
  function builtinEndpoints() {
    return [
      {
        id: 'cloudflare',
        label: 'Cloudflare Speed (APAC / anycast edge)',
        provider: 'Cloudflare',
        region: 'APAC edge (auto-routed)',
        pingUrl: 'https://speed.cloudflare.com/cdn-cgi/trace',
        traceUrl: 'https://speed.cloudflare.com/cdn-cgi/trace',
        traceIsPing: true,
        downloadUrl: 'https://speed.cloudflare.com/__down',
        downloadBytesParam: 'bytes',
        uploadUrl: 'https://speed.cloudflare.com/__up',
        supportsPing: true,
        supportsDownload: true,
        supportsUpload: true,
        preferredColos: APAC_PREFERRED_COLOS,
      },
      {
        id: 'github-fastly',
        label: 'GitHub Raw (Fastly edge, download fallback)',
        provider: 'GitHub Raw / Fastly',
        region: 'Global edge (APAC PoP)',
        pingUrl: 'https://raw.githubusercontent.com/cloudflare/speedtest/master/README.md',
        traceUrl: null,
        downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',
        downloadBytesParam: null, // fixed 17.7MB file; stream is aborted at test duration
        uploadUrl: null,
        supportsPing: true,
        supportsDownload: true,
        supportsUpload: false,
      },
    ];
  }

  function selfHostedEndpoint(apiBase) {
    const base = String(apiBase || '').replace(/\/+$/, '');
    if (!base) return null;
    return {
      id: 'self-hosted',
      label: 'Self-hosted FR ISP Test (custom / Singapore VPS)',
      provider: 'FR ISP Test backend',
      region: 'Custom / Singapore VPS',
      pingUrl: base + '/api/st/ping',
      traceUrl: base + '/api/st/info',
      infoUrl: base + '/api/st/info',
      traceIsPing: false,
      downloadUrl: base + '/api/st/download',
      downloadBytesParam: 'bytes',
      uploadUrl: base + '/api/st/upload',
      supportsPing: true,
      supportsDownload: true,
      supportsUpload: true,
    };
  }

  function customEndpoint(custom) {
    if (!custom || !custom.downloadUrl) return null;
    return {
      id: 'custom',
      label: custom.label || 'Custom endpoint',
      provider: custom.provider || 'Custom',
      region: custom.region || 'Custom route',
      pingUrl: custom.pingUrl || custom.downloadUrl,
      traceUrl: null,
      traceIsPing: false,
      infoUrl: null,
      downloadUrl: custom.downloadUrl,
      downloadBytesParam: custom.downloadBytesParam === false ? null : (custom.downloadBytesParam || null),
      uploadUrl: custom.uploadUrl || null,
      supportsPing: true,
      supportsDownload: true,
      supportsUpload: !!custom.uploadUrl,
    };
  }

  // ---------------------------------------------------------------------------
  // Defaults
  // ---------------------------------------------------------------------------
  const DEFAULTS = {
    pingSamples: 12,          // measured RTT samples (10-15 recommended)
    pingWarmup: 3,            // discarded (TLS / connection warmup)
    pingIntervalMs: 45,
    pingTimeoutMs: 2500,
    downloadStreams: 4,       // 4-6 parallel streams
    downloadDurationMs: 8000,
    downloadWarmupMs: 1200,   // excluded from steady-state avg
    downloadChunkBytes: 25 * 1000 * 1000,
    maxDownloadBytes: 300 * 1000 * 1000,
    requestTimeoutMs: 25000,
    uploadCalibrationBytes: 2 * MB,
    uploadTimeoutMs: 45000,
    disableCache: true,
    endpoints: null,          // resolved by caller; falls back to built-ins
  };

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!Number.isFinite(v)) return lo;
    return Math.min(hi, Math.max(lo, v));
  }

  function round(v, d) {
    if (v == null || !Number.isFinite(v)) return null;
    const p = Math.pow(10, d == null ? 2 : d);
    return Math.round(v * p) / p;
  }

  function nonce() {
    const r = Math.floor(Math.random() * 0xffffffff).toString(36);
    return Date.now().toString(36) + '-' + r + '-' + Math.floor(Math.random() * 1e6).toString(36);
  }

  function baseHref() {
    if (typeof location !== 'undefined' && location.href) return location.href;
    return 'http://localhost/';
  }

  function addQuery(url, params) {
    const u = new URL(url, baseHref());
    Object.keys(params).forEach(function (k) {
      const v = params[k];
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    });
    return u.toString();
  }

  function originOf(url) {
    try { return new URL(url, baseHref()).origin; } catch (_) { return null; }
  }

  function isCrossOrigin(url) {
    if (typeof location === 'undefined') return false;
    const o = originOf(url);
    return !!o && o !== location.origin;
  }

  function sleep(ms, signal) {
    return new Promise(function (resolve) {
      if (signal && signal.aborted) return resolve();
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        if (signal) signal.removeEventListener('abort', done);
        resolve();
      }
      if (signal) signal.addEventListener('abort', done, { once: true });
    });
  }

  function parseTrace(text) {
    const out = {};
    String(text || '').trim().split(/\r?\n/).forEach(function (line) {
      const i = line.indexOf('=');
      if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    });
    return out;
  }

  function describeServer(ep, rawInfo, headers) {
    const info = rawInfo || {};
    const colo = (info.colo || (headers && headers.colo) || '').toUpperCase() || null;
    const loc = (info.loc || info.country || (headers && headers.country) || '').toUpperCase() || null;
    const cityFromMap = colo && COLO_INFO[colo] ? COLO_INFO[colo].city : null;
    const countryFromMap = colo && COLO_INFO[colo] ? COLO_INFO[colo].country : null;
    const country = loc || countryFromMap || null;
    const city = info.city || cityFromMap || null;
    const provider = info.provider || ep.provider || 'Unknown';
    const serverName = info.server || null;
    const region = info.region || ep.region || 'International';
    const isApac = !!(country && APAC_COUNTRIES.has(country)) ||
      !!(colo && ['SIN', 'HKG', 'NRT', 'KIX', 'TPE', 'ICN', 'KUL', 'BKK', 'CGK', 'MNL', 'SYD', 'MEL', 'BOM', 'DEL', 'MAA', 'BLR', 'CCU', 'DAC'].indexOf(colo) >= 0);
    const preferredList = ep.preferredColos || APAC_PREFERRED_COLOS;
    const preferredColoHit = !!(colo && preferredList.indexOf(colo) >= 0);
    const place = [city, country].filter(Boolean).join(', ');
    let label = provider;
    if (serverName) label += ' ' + serverName;
    if (colo) label += ' ' + colo;
    if (place) label += ' (' + place + ')';
    return {
      endpointId: ep.id,
      provider: provider,
      label: label,
      colo: colo,
      loc: country,
      city: city,
      country: country,
      countryName: country ? (COUNTRY_NAMES[country] || country) : null,
      region: region,
      isApac: isApac,
      preferredColoHit: preferredColoHit,
      ip: info.ip || null,
      tls: info.tls || null,
      http: info.http || null,
      warp: info.warp || null,
      raw: Object.keys(info).length ? info : null,
    };
  }

  // ---------------------------------------------------------------------------
  // Errors
  // ---------------------------------------------------------------------------
  function httpError(status) {
    const e = new Error('HTTP ' + status);
    e.code = 'HTTP_' + status;
    e.status = status;
    return e;
  }

  function makeError(code, message) {
    const e = new Error(message || code);
    e.code = code;
    return e;
  }

  function normalizeError(e, req) {
    if (req && req.timedOut && req.timedOut()) {
      return { code: 'TIMEOUT', message: 'Request timed out' };
    }
    if (e && e.code) return { code: e.code, message: e.message || String(e.code) };
    if (e && e.name === 'AbortError') return { code: 'ABORTED', message: 'Cancelled' };
    const msg = String((e && e.message) || e || 'Unknown error');
    if (/Failed to fetch|NetworkError|Load failed|Network request failed/i.test(msg)) {
      return { code: 'CORS_OR_NETWORK', message: 'Network unreachable or blocked by CORS: ' + msg };
    }
    if (/Mixed Content|insecure/i.test(msg)) {
      return { code: 'MIXED_CONTENT', message: msg };
    }
    return { code: 'NETWORK', message: msg };
  }

  // ---------------------------------------------------------------------------
  // Run context (master AbortController)
  // ---------------------------------------------------------------------------
  function createRunContext() {
    const ctrl = new AbortController();
    const ctx = {
      aborted: false,
      reason: null,
      signal: ctrl.signal,
      noCacheOrigins: new Set(),
      noCacheOption: false,
      uploadFormData: false,
      randomBlock: null,
      abort: function (reason) {
        if (ctx.aborted) return;
        ctx.aborted = true;
        ctx.reason = reason || 'user';
        try { ctrl.abort(); } catch (_) {}
      },
    };
    return ctx;
  }

  function makeRequest(run, timeoutMs) {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(function () {
      timedOut = true;
      try { ctrl.abort(); } catch (_) {}
    }, Math.max(1, timeoutMs || 1000));
    const onRunAbort = function () { try { ctrl.abort(); } catch (_) {} };
    if (run.aborted || run.signal.aborted) {
      onRunAbort();
    } else {
      run.signal.addEventListener('abort', onRunAbort, { once: true });
    }
    return {
      signal: ctrl.signal,
      timedOut: function () { return timedOut; },
      abort: function () { try { ctrl.abort(); } catch (_) {} },
      cleanup: function () {
        clearTimeout(timer);
        run.signal.removeEventListener('abort', onRunAbort);
      },
    };
  }

  // fetch() with cache:no-store, falling back if a browser turns the cache
  // option into CORS-unsafe request headers (e.g. strict allow-header lists).
  async function fetchWithCachePolicy(url, opts, req, run, cfg) {
    const cross = isCrossOrigin(url);
    const origin = cross ? originOf(url) : null;
    const wantsNoStore = cfg.disableCache !== false && opts.cache === 'no-store';
    const skipCacheOpt = cross && ((origin && run.noCacheOrigins.has(origin)) || run.noCacheOption);

    if (wantsNoStore && !skipCacheOpt) {
      try {
        return await fetch(url, Object.assign({}, opts, { signal: req.signal }));
      } catch (e) {
        if (!cross || run.aborted || req.timedOut() || !(e instanceof TypeError)) throw e;
        // Retry without the cache option; unique nonces + server no-store still prevent caching.
        if (origin) run.noCacheOrigins.add(origin);
        else run.noCacheOption = true;
      }
    }
    const o = Object.assign({}, opts, { signal: req.signal });
    delete o.cache;
    return fetch(url, o);
  }

  // A child run shares cache-policy discoveries with its parent and is
  // cancelled automatically when the parent run stops (and vice versa).
  function createChildRun(parent) {
    const ctrl = new AbortController();
    const child = {
      signal: ctrl.signal,
      get aborted() { return ctrl.signal.aborted; },
      noCacheOrigins: parent && parent.noCacheOrigins ? parent.noCacheOrigins : new Set(),
      noCacheOption: !!(parent && parent.noCacheOption),
      abort: function () { try { ctrl.abort(); } catch (_) {} },
      detach: null,
    };
    const onParentAbort = function () { child.abort(); };
    if (parent && parent.aborted) child.abort();
    else if (parent && parent.signal) parent.signal.addEventListener('abort', onParentAbort, { once: true });
    child.detach = function () {
      if (parent && parent.signal) parent.signal.removeEventListener('abort', onParentAbort);
    };
    return child;
  }

  // Small latency probes fired while download/upload is saturating the link.
  // The first probe is a discard warm-up; only steady samples are reported.
  async function measureLoadedLatencyBurst(ep, cfg, run, count) {
    const url = ep.pingUrl || ep.traceUrl || ep.downloadUrl;
    if (!url) return { ok: false, avgMs: null, jitterMs: null, lossPercent: null, samples: 0 };
    const warmup = 1;
    const total = warmup + Math.max(1, count || 4);
    const rtts = [];
    let failed = 0;
    const timeout = Math.min(cfg.pingTimeoutMs || 2500, 3000);

    for (let i = 0; i < total; i++) {
      if (run.aborted) break;
      const isWarmup = i < warmup;
      const req = makeRequest(run, timeout);
      const t0 = now();
      try {
        const res = await fetchWithCachePolicy(addQuery(url, { t: Date.now(), r: nonce(), load: 1 }), {
          method: 'GET', cache: 'no-store', credentials: 'omit', mode: 'cors',
        }, req, run, cfg);
        if (!res.ok) throw httpError(res.status);
        await res.arrayBuffer();
        const rtt = now() - t0;
        if (!isWarmup) rtts.push(rtt);
      } catch (e) {
        const err = normalizeError(e, req);
        if (run.aborted || err.code === 'ABORTED') break;
        if (!isWarmup) failed++;
      } finally {
        req.cleanup();
      }
      if (i < total - 1) await sleep(60, run.signal);
    }

    const measured = rtts.length + failed;
    if (!measured) return { ok: false, avgMs: null, jitterMs: null, lossPercent: null, samples: 0 };
    const avg = rtts.length ? rtts.reduce(function (a, b) { return a + b; }, 0) / rtts.length : null;
    let jitter = null;
    if (rtts.length >= 2) {
      let sum = 0;
      for (let j = 1; j < rtts.length; j++) sum += Math.abs(rtts[j] - rtts[j - 1]);
      jitter = sum / (rtts.length - 1);
    } else if (rtts.length === 1) {
      jitter = 0;
    }
    return {
      ok: rtts.length > 0,
      avgMs: round(avg, 2),
      jitterMs: round(jitter, 2),
      lossPercent: round((failed / measured) * 100, 1),
      samples: rtts.length,
      sent: measured,
      failed: failed,
    };
  }

  function edgeMetaFromResponse(headers) {
    if (!headers || typeof headers.get !== 'function') return null;
    const asn = headers.get('cf-meta-asn') || headers.get('asn');
    const colo = headers.get('cf-meta-colo') || headers.get('colo');
    const city = headers.get('cf-meta-city') || headers.get('city');
    const country = headers.get('cf-meta-country') || headers.get('country');
    const ip = headers.get('cf-meta-ip');
    if (!asn && !colo && !city && !country && !ip) return null;
    return { asn: asn || null, colo: colo || null, city: city || null, country: country || null, ip: ip || null };
  }

  // ---------------------------------------------------------------------------
  // Ping / jitter / loss
  // ---------------------------------------------------------------------------
  async function measurePingEndpoint(ep, cfg, run, emit) {
    const pingUrl = ep.pingUrl || ep.traceUrl || ep.downloadUrl;
    if (!pingUrl) return { ok: false, errors: [{ code: 'NO_PING_URL', message: 'Endpoint has no ping URL' }] };

    const warmup = Math.max(0, Math.floor(cfg.pingWarmup));
    const samples = Math.max(1, Math.floor(cfg.pingSamples));
    const total = warmup + samples;
    const traceIsPing = !!ep.traceIsPing;
    const rtts = [];
    const warmupRtts = [];
    const errors = [];
    let okCount = 0;
    let postFail = 0;
    let warmupFail = 0;
    let info = null;
    let sentPost = 0;

    emit({
      type: 'phase', phase: 'ping', status: 'start', endpointId: ep.id, endpoint: ep.label,
      warmup: warmup, samples: samples,
    });

    for (let i = 0; i < total; i++) {
      if (run.aborted) break;
      const isWarmup = i < warmup;
      if (!isWarmup) sentPost++;
      const url = addQuery(pingUrl, { t: Date.now(), r: nonce() });
      const req = makeRequest(run, cfg.pingTimeoutMs);
      const t0 = now();
      try {
        const res = await fetchWithCachePolicy(url, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'omit',
          mode: 'cors',
        }, req, run, cfg);
        if (!res.ok) throw httpError(res.status);
        const text = await res.text();
        const rtt = now() - t0;
        okCount++;
        if (traceIsPing && !info) info = parseTrace(text);
        if (isWarmup) {
          warmupRtts.push(rtt);
        } else {
          rtts.push(rtt);
          emit({
            type: 'ping',
            phase: 'ping',
            index: rtts.length,
            total: samples,
            rtt: round(rtt, 2),
            lossPercent: round((postFail / Math.max(1, sentPost)) * 100, 1),
          });
        }
      } catch (e) {
        if (run.aborted) break;
        const err = normalizeError(e, req);
        if (isWarmup) {
          warmupFail++;
        } else {
          postFail++;
          if (errors.length < 6) errors.push(err);
          emit({
            type: 'ping',
            phase: 'ping',
            index: Math.min(samples, rtts.length + postFail),
            total: samples,
            rtt: null,
            error: err,
            lossPercent: round((postFail / Math.max(1, sentPost)) * 100, 1),
          });
        }
      } finally {
        req.cleanup();
      }
      if (i < total - 1) await sleep(cfg.pingIntervalMs, run.signal);
    }

    if (!okCount) {
      if (!errors.length) {
        errors.push({ code: run.aborted ? 'ABORTED' : 'PING_FAILED', message: 'No ping response received' });
      }
      return { ok: false, errors: errors, sent: total, warmupFail: warmupFail };
    }

    let infoData = info;
    if (!infoData && ep.infoUrl) {
      infoData = await fetchServerInfo(ep, cfg, run);
    }
    const server = describeServer(ep, infoData, null);

    const min = rtts.length ? Math.min.apply(null, rtts) : null;
    const max = rtts.length ? Math.max.apply(null, rtts) : null;
    const avg = rtts.length ? rtts.reduce(function (a, b) { return a + b; }, 0) / rtts.length : null;
    let jitter = null;
    if (rtts.length >= 2) {
      let sum = 0;
      for (let j = 1; j < rtts.length; j++) sum += Math.abs(rtts[j] - rtts[j - 1]);
      jitter = sum / (rtts.length - 1);
    } else if (rtts.length === 1) {
      jitter = 0;
    }
    const lossPercent = sentPost > 0 ? (postFail / sentPost) * 100 : null;

    return {
      ok: true,
      endpointId: ep.id,
      server: server,
      ping: {
        ok: true,
        endpointId: ep.id,
        minMs: round(min, 2),
        avgMs: round(avg, 2),
        maxMs: round(max, 2),
        jitterMs: round(jitter, 2),
        lossPercent: round(lossPercent, 1),
        samples: rtts.map(function (v) { return round(v, 2); }),
        warmupSamples: warmup,
        warmupAvgMs: warmupRtts.length ? round(warmupRtts.reduce(function (a, b) { return a + b; }, 0) / warmupRtts.length, 2) : null,
        warmupFailures: warmupFail,
        sent: sentPost,
        received: rtts.length,
        failed: postFail,
      },
      errors: errors,
    };
  }

  async function fetchServerInfo(ep, cfg, run) {
    if (!ep.infoUrl) return null;
    const req = makeRequest(run, 3500);
    try {
      const res = await fetchWithCachePolicy(addQuery(ep.infoUrl, { t: Date.now(), r: nonce() }), {
        method: 'GET', cache: 'no-store', credentials: 'omit', mode: 'cors',
      }, req, run, cfg);
      if (!res.ok) return null;
      const text = await res.text();
      try { return JSON.parse(text); } catch (_) { return parseTrace(text); }
    } catch (_) {
      return null;
    } finally {
      req.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // Download (parallel streams, steady-state average)
  // ---------------------------------------------------------------------------
  function computeWindowMbps(samples, idx, windowMs) {
    const cur = samples[idx];
    if (!cur) return 0;
    let ref = samples[Math.max(0, idx - 5)];
    for (let i = idx - 1; i >= 0; i--) {
      const dt = cur.t - samples[i].t;
      if (dt > windowMs) break;
      ref = samples[i];
    }
    const dtSec = (cur.t - ref.t) / 1000;
    if (dtSec <= 0.001) return 0;
    return Math.max(0, ((cur.bytes - ref.bytes) * 8 / 1e6) / dtSec);
  }

  async function measureDownloadEndpoint(ep, cfg, run, emit) {
    if (!ep.downloadUrl) {
      return { ok: false, errors: [{ code: 'NO_DOWNLOAD_URL', message: 'Endpoint has no download URL' }] };
    }
    const streams = clamp(cfg.downloadStreams, 1, 8);
    const duration = clamp(cfg.downloadDurationMs, 1500, 60000);
    const warmupMs = Math.min(cfg.downloadWarmupMs, duration * 0.35);
    const start = now();
    const endAt = start + duration;
    const maxBytes = cfg.maxDownloadBytes || 300 * 1000 * 1000;
    const chunkBytes = Math.max(100000, cfg.downloadChunkBytes || 25000000);
    const reqTimeout = Math.max(cfg.requestTimeoutMs || 25000, duration + 8000);

    let totalBytes = 0;
    let stopped = false;
    const errors = [];
    const samples = [];
    const activeReqs = new Set();
    let lastSampleAt = start;
    let lastSampleBytes = 0;
    let edgeMeta = null;
    const loadedChild = createChildRun(run);
    let loadedTask = null;
    let loadedTimer = null;

    emit({
      type: 'phase', phase: 'download', status: 'start',
      endpointId: ep.id, endpoint: ep.label, streams: streams,
      durationMs: duration, warmupMs: warmupMs,
    });

    function snapshot(force) {
      const t = now() - start;
      const dt = Math.max((now() - lastSampleAt) / 1000, 0.001);
      const inst = ((totalBytes - lastSampleBytes) * 8 / 1e6) / dt;
      const cur = { t: t, bytes: totalBytes, mbps: inst };
      samples.push(cur);
      if (samples.length > 900) samples.shift();
      lastSampleAt = now();
      lastSampleBytes = totalBytes;
      const live = computeWindowMbps(samples, samples.length - 1, 700);
      emit({
        type: 'download',
        phase: 'download',
        mbps: round(live, 2),
        bytes: totalBytes,
        elapsedMs: round(t, 0),
        durationMs: duration,
        warmup: t < warmupMs,
      });
    }

    const timer = setInterval(function () { if (!stopped && !run.aborted) snapshot(false); }, 200);

    function buildUrl() {
      const params = { t: Date.now(), r: nonce() };
      if (ep.downloadBytesParam) params[ep.downloadBytesParam] = chunkBytes;
      return addQuery(ep.downloadUrl, params);
    }

    async function streamLoop() {
      while (!run.aborted && !stopped && now() < endAt && totalBytes < maxBytes) {
        const req = makeRequest(run, reqTimeout);
        activeReqs.add(req);
        try {
          const res = await fetchWithCachePolicy(buildUrl(), {
            method: 'GET',
            cache: 'no-store',
            credentials: 'omit',
            mode: 'cors',
          }, req, run, cfg);
          if (!res.ok) throw httpError(res.status);
          if (!edgeMeta) edgeMeta = edgeMetaFromResponse(res.headers);
          if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            try {
              while (true) {
                if (run.aborted || stopped || now() >= endAt || totalBytes >= maxBytes) {
                  try { await reader.cancel(); } catch (_) {}
                  break;
                }
                const chunk = await reader.read();
                if (chunk.done) break;
                if (chunk.value && chunk.value.byteLength) totalBytes += chunk.value.byteLength;
              }
            } finally {
              try { reader.releaseLock(); } catch (_) {}
            }
          } else {
            const buf = await res.arrayBuffer();
            totalBytes += buf.byteLength || 0;
          }
        } catch (e) {
          if (run.aborted || stopped || now() >= endAt || totalBytes >= maxBytes) break;
          const err = normalizeError(e, req);
          if (errors.length < 10) errors.push(err);
          if (totalBytes === 0 && errors.length >= streams) {
            stopped = true;
            break;
          }
          await sleep(120, run.signal);
        } finally {
          activeReqs.delete(req);
          req.cleanup();
        }
      }
    }

    const tasks = [];
    for (let s = 0; s < streams; s++) {
      tasks.push(streamLoop());
    }
    const allDone = Promise.allSettled(tasks);

    // Once warm-up is over, fire a short latency burst under load to expose bufferbloat.
    loadedTimer = setTimeout(function () {
      if (stopped || run.aborted) return;
      loadedTask = measureLoadedLatencyBurst(ep, cfg, loadedChild, 4);
    }, Math.min(endAt - start - 200, warmupMs + 700));

    // Wait for the test window, all streams finishing early (fatal error), or user abort.
    await new Promise(function (resolve) {
      let done = false;
      const finish = function () { if (done) return; done = true; cleanup(); resolve(); };
      const timerEnd = setTimeout(finish, Math.max(0, endAt - now()));
      const onAbort = function () { finish(); };
      run.signal.addEventListener('abort', onAbort, { once: true });
      allDone.then(function () {
        // Streams normally loop until endAt; if they all exited early
        // (fatal failure, byte cap reached, or abort), the test is over.
        finish();
      });
      function cleanup() {
        clearTimeout(timerEnd);
        run.signal.removeEventListener('abort', onAbort);
      }
    });

    stopped = true;
    clearInterval(timer);
    clearTimeout(loadedTimer);
    loadedChild.abort();
    activeReqs.forEach(function (req) { req.abort(); });
    // Wait briefly for aborted fetches to settle.
    await Promise.race([allDone, sleep(1200)]);
    for (const req of activeReqs) req.abort();
    let loaded = null;
    if (loadedTask) {
      try { loaded = await loadedTask; } catch (_) { loaded = null; }
    }
    loadedChild.detach();
    snapshot(true);

    const endTime = now();
    const elapsedMs = Math.max(1, endTime - start);
    const finalT = elapsedMs;

    if (!totalBytes) {
      if (!errors.length) errors.push({ code: run.aborted ? 'ABORTED' : 'DOWNLOAD_FAILED', message: 'No download bytes received' });
      return { ok: false, endpointId: ep.id, errors: errors, bytes: 0, seconds: round(elapsedMs / 1000, 3) };
    }

    // Split warmup vs steady-state using the sample timeline.
    let warmSample = null;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].t >= warmupMs) { warmSample = samples[i]; break; }
    }
    let warmupBytes = totalBytes;
    let warmupActualMs = finalT;
    if (warmSample) {
      warmupBytes = warmSample.bytes;
      warmupActualMs = Math.max(1, warmSample.t);
    }
    const steadyBytes = Math.max(0, totalBytes - warmupBytes);
    const steadyMs = Math.max(1, finalT - warmupActualMs);
    const steadyMbps = ((steadyBytes * 8 / 1e6) / (steadyMs / 1000));
    const overallMbps = ((totalBytes * 8 / 1e6) / (finalT / 1000));
    const warmupMbps = warmupActualMs > 50 ? ((warmupBytes * 8 / 1e6) / (warmupActualMs / 1000)) : null;

    let peakMbps = 0;
    let peakStartIdx = samples.findIndex(function (s) { return s.t >= warmupMs + 1000; });
    if (peakStartIdx < 0) {
      peakStartIdx = Math.max(0, samples.findIndex(function (s) { return s.t >= warmupMs; }));
    }
    for (let i = peakStartIdx; i < samples.length; i++) {
      const m = computeWindowMbps(samples, i, 1000);
      if (m > peakMbps) peakMbps = m;
    }
    if (!peakMbps) peakMbps = steadyMbps;

    // Downsample timeline for UI/chart (max ~160 points).
    const step = Math.max(1, Math.ceil(samples.length / 160));
    const timeline = [];
    for (let i = 0; i < samples.length; i += step) {
      timeline.push({ t: round(samples[i].t, 0), mbps: round(samples[i].mbps, 2) });
    }

    const out = {
      ok: true,
      endpointId: ep.id,
      bytes: totalBytes,
      seconds: round(finalT / 1000, 3),
      streams: streams,
      mbps: round(steadyMbps, 2),
      steadyMbps: round(steadyMbps, 2),
      overallMbps: round(overallMbps, 2),
      peakMbps: round(peakMbps, 2),
      warmupMbps: round(warmupMbps, 2),
      warmupMs: round(warmupActualMs, 0),
      warmupBytes: warmupBytes,
      steadyBytes: steadyBytes,
      steadyMs: round(steadyMs, 0),
      loadedPingMs: loaded && loaded.ok ? loaded.avgMs : null,
      loadedJitterMs: loaded && loaded.ok ? loaded.jitterMs : null,
      loadedLossPercent: loaded && loaded.ok ? loaded.lossPercent : null,
      loadedSamples: loaded && loaded.ok ? loaded.samples : 0,
      edgeMeta: edgeMeta,
      errorsCount: errors.length,
      timeline: timeline,
    };
    emit({
      type: 'download', phase: 'download', done: true,
      mbps: out.mbps, peakMbps: out.peakMbps, bytes: totalBytes,
      elapsedMs: round(finalT, 0), durationMs: duration,
    });
    return { ok: true, endpointId: ep.id, download: out, errors: errors, partial: errors.length > 0 };
  }

  // ---------------------------------------------------------------------------
  // Upload (adaptive ramp-up, XHR progress for live Mbps)
  // ---------------------------------------------------------------------------
  function getRandomBlock(run) {
    if (run.randomBlock) return run.randomBlock;
    const block = new Uint8Array(1024 * 1024);
    const c = typeof crypto !== 'undefined' ? crypto : null;
    if (c && typeof c.getRandomValues === 'function') {
      for (let off = 0; off < block.length; off += 65536) {
        c.getRandomValues(block.subarray(off, Math.min(off + 65536, block.length)));
      }
    } else {
      for (let i = 0; i < block.length; i++) block[i] = (Math.random() * 256) | 0;
    }
    run.randomBlock = block;
    return block;
  }

  function makeBlob(run, size) {
    const block = getRandomBlock(run);
    const parts = [];
    let remaining = size;
    while (remaining > 0) {
      const take = Math.min(remaining, block.length);
      parts.push(take === block.length ? block : block.subarray(0, take));
      remaining -= take;
    }
    return new Blob(parts, { type: 'application/octet-stream' });
  }

  function pickUploadPlan(calMbps) {
    if (calMbps < 4) return { sizeBytes: 2 * MB, streams: 1 };
    if (calMbps < 15) return { sizeBytes: 4 * MB, streams: 1 };
    if (calMbps < 40) return { sizeBytes: 4 * MB, streams: 2 };
    if (calMbps < 100) return { sizeBytes: 8 * MB, streams: 2 };
    if (calMbps < 250) return { sizeBytes: 16 * MB, streams: 2 };
    return { sizeBytes: 25 * MB, streams: 2 };
  }

  function xhrUpload(url, blob, opts) {
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      let settled = false;

      function cleanup() {
        opts.run.signal.removeEventListener('abort', onRunAbort);
      }
      function finish(fn, arg) {
        if (settled) return;
        settled = true;
        cleanup();
        fn(arg);
      }
      function onRunAbort() {
        try { xhr.abort(); } catch (_) {}
        const e = makeError('ABORTED', 'Cancelled');
        e.name = 'AbortError';
        finish(reject, e);
      }

      if (opts.run.aborted) return onRunAbort();
      opts.run.signal.addEventListener('abort', onRunAbort, { once: true });

      try {
        xhr.open('POST', url, true);
        xhr.timeout = opts.timeoutMs;
        if (opts.formData) {
          // Browser sets multipart/form-data boundary automatically (CORS-safelisted).
        } else {
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        }
        xhr.upload.onprogress = function (ev) {
          if (ev && ev.lengthComputable && typeof opts.onProgress === 'function') {
            opts.onProgress(ev.loaded, ev.total);
          }
        };
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 400) finish(resolve, null);
          else finish(reject, httpError(xhr.status));
        };
        xhr.onerror = function () {
          finish(reject, makeError('CORS_OR_NETWORK', 'Upload failed (network/CORS blocked)'));
        };
        xhr.ontimeout = function () {
          finish(reject, makeError('TIMEOUT', 'Upload timed out'));
        };
        xhr.onabort = function () {
          if (opts.run.aborted) return;
          const e = makeError('ABORTED', 'Cancelled');
          e.name = 'AbortError';
          finish(reject, e);
        };

        let body;
        if (opts.formData) {
          body = new FormData();
          body.append('file', blob, 'speedtest.bin');
        } else {
          body = blob;
        }
        xhr.send(body);
      } catch (e) {
        finish(reject, e);
      }
    });
  }

  async function postUploadResilient(ep, cfg, run, blob, onProgress) {
    const url = addQuery(ep.uploadUrl, { t: Date.now(), r: nonce() });
    const timeoutMs = Math.max(cfg.uploadTimeoutMs || 45000, 15000);
    if (run.uploadFormData) {
      return xhrUpload(url, blob, { run: run, timeoutMs: timeoutMs, formData: true, onProgress: onProgress });
    }
    try {
      return await xhrUpload(url, blob, { run: run, timeoutMs: timeoutMs, formData: false, onProgress: onProgress });
    } catch (e) {
      if (run.aborted || !e || e.code !== 'CORS_OR_NETWORK') throw e;
      // Retry as FormData (multipart POST is CORS-safelisted and often accepted by echo endpoints).
      run.uploadFormData = true;
      return xhrUpload(url, blob, { run: run, timeoutMs: timeoutMs, formData: true, onProgress: onProgress });
    }
  }

  async function measureUploadEndpoint(ep, cfg, run, emit) {
    if (!ep.uploadUrl) {
      return { ok: false, errors: [{ code: 'UPLOAD_UNSUPPORTED', message: 'Endpoint has no upload URL' }] };
    }
    emit({
      type: 'phase', phase: 'upload', status: 'start', endpointId: ep.id, endpoint: ep.label,
      calibrationBytes: cfg.uploadCalibrationBytes,
    });

    // 1) Calibration / warmup (discarded)
    const calSize = Math.max(256 * 1024, cfg.uploadCalibrationBytes || 2 * MB);
    const calBlob = makeBlob(run, calSize);
    const calStart = now();
    let calLoaded = 0;
    try {
      await postUploadResilient(ep, cfg, run, calBlob, function (loaded) {
        calLoaded = loaded;
        const elapsedMs = Math.max(1, now() - calStart);
        const mbps = (loaded * 8 / 1e6) / (elapsedMs / 1000);
        emit({
          type: 'upload', phase: 'upload', state: 'calibrate',
          mbps: round(mbps, 2), bytes: calLoaded, totalBytes: calSize,
          elapsedMs: round(elapsedMs, 0),
        });
      });
    } catch (e) {
      if (run.aborted) {
        return { ok: false, endpointId: ep.id, errors: [{ code: 'ABORTED', message: 'Cancelled' }] };
      }
      const err = normalizeError(e, null);
      return { ok: false, endpointId: ep.id, errors: [err], bytes: 0, seconds: 0 };
    }
    const calSec = Math.max(0.01, (now() - calStart) / 1000);
    const calMbps = (calSize * 8 / 1e6) / calSec;

    // 2) Measured phase sized from calibration
    const plan = pickUploadPlan(calMbps);
    const totalBytesPlanned = plan.sizeBytes * plan.streams;
    const blob = makeBlob(run, plan.sizeBytes);
    let loadedTotal = 0;
    const start = now();
    const loadedChild = createChildRun(run);
    let loadedTask = null;
    let loadedTimer = setTimeout(function () {
      if (!run.aborted) loadedTask = measureLoadedLatencyBurst(ep, cfg, loadedChild, 3);
    }, 350);

    emit({
      type: 'upload', phase: 'upload', state: 'measure', start: true,
      mbps: round(calMbps, 2), bytes: 0, totalBytes: totalBytesPlanned,
      streams: plan.streams, sizeBytes: plan.sizeBytes, warmupMbps: round(calMbps, 2),
    });

    const progress = {};
    function onStreamProgress(idx, loaded, total) {
      progress[idx] = { loaded: loaded, total: total };
      loadedTotal = 0;
      for (const k in progress) loadedTotal += Math.min(progress[k].loaded, progress[k].total || plan.sizeBytes);
      const elapsedMs = Math.max(1, now() - start);
      const mbps = (loadedTotal * 8 / 1e6) / (elapsedMs / 1000);
      emit({
        type: 'upload', phase: 'upload', state: 'measure',
        mbps: round(mbps, 2), bytes: loadedTotal, totalBytes: totalBytesPlanned,
        elapsedMs: round(elapsedMs, 0),
      });
    }

    const tasks = [];
    for (let i = 0; i < plan.streams; i++) {
      (function (idx) {
        tasks.push(postUploadResilient(ep, cfg, run, blob, function (loaded, total) {
          onStreamProgress(idx, loaded, total);
        }));
      })(i);
    }
    const settled = await Promise.allSettled(tasks);
    const elapsedSec = Math.max(0.01, (now() - start) / 1000);
    clearTimeout(loadedTimer);
    loadedChild.abort();
    let loaded = null;
    if (loadedTask) {
      try { loaded = await loadedTask; } catch (_) { loaded = null; }
    }
    loadedChild.detach();
    const fulfilled = settled.filter(function (s) { return s.status === 'fulfilled'; }).length;
    const errors = [];
    settled.forEach(function (s) {
      if (s.status === 'rejected') {
        const err = normalizeError(s.reason, null);
        if (errors.length < 6) errors.push(err);
      }
    });

    if (!fulfilled) {
      if (!errors.length) errors.push({ code: run.aborted ? 'ABORTED' : 'UPLOAD_FAILED', message: 'Upload failed' });
      return { ok: false, endpointId: ep.id, errors: errors, bytes: 0, seconds: round(elapsedSec, 3), warmupMbps: round(calMbps, 2) };
    }

    const sentBytes = fulfilled * plan.sizeBytes;
    const mbps = (sentBytes * 8 / 1e6) / elapsedSec;
    const out = {
      ok: true,
      endpointId: ep.id,
      bytes: sentBytes,
      plannedBytes: totalBytesPlanned,
      seconds: round(elapsedSec, 3),
      streams: plan.streams,
      chunkBytes: plan.sizeBytes,
      mbps: round(mbps, 2),
      peakMbps: round(mbps, 2),
      warmupMbps: round(calMbps, 2),
      loadedPingMs: loaded && loaded.ok ? loaded.avgMs : null,
      loadedJitterMs: loaded && loaded.ok ? loaded.jitterMs : null,
      loadedLossPercent: loaded && loaded.ok ? loaded.lossPercent : null,
      loadedSamples: loaded && loaded.ok ? loaded.samples : 0,
      calibrationBytes: calSize,
      payloadMode: run.uploadFormData ? 'formdata' : 'binary',
      errorsCount: errors.length,
    };
    emit({
      type: 'upload', phase: 'upload', state: 'done', done: true,
      mbps: out.mbps, bytes: sentBytes, totalBytes: totalBytesPlanned,
      elapsedMs: round(elapsedSec * 1000, 0),
    });
    return { ok: true, endpointId: ep.id, upload: out, errors: errors, partial: errors.length > 0 };
  }

  // ---------------------------------------------------------------------------
  // Optional local/BDIX baseline download (single stream, on-demand only)
  // ---------------------------------------------------------------------------
  async function probeLocalDownload(url, options, onProgress) {
    const opts = Object.assign({
      durationMs: 3000,
      warmupMs: 500,
      timeoutMs: 12000,
      maxBytes: 120 * 1000 * 1000,
      bytesParam: null,
      bytes: 4 * MB,
      signal: null,
    }, options || {});
    if (!url) return { ok: false, mbps: 0, bytes: 0, seconds: 0, errors: [{ code: 'NO_LOCAL_URL', message: 'No local URL configured' }] };

    const ctrl = new AbortController();
    const parentSignal = opts.signal;
    let parentAborted = false;
    const onParentAbort = function () { parentAborted = true; try { ctrl.abort(); } catch (_) {} };
    if (parentSignal) {
      if (parentSignal.aborted) onParentAbort();
      else parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    const run = {
      signal: ctrl.signal,
      get aborted() { return ctrl.signal.aborted; },
      noCacheOrigins: new Set(),
      noCacheOption: false,
    };
    const cfg = { disableCache: true };
    const durationMs = clamp(opts.durationMs, 1000, 15000);
    const warmupMs = Math.min(clamp(opts.warmupMs, 0, 3000), durationMs * 0.4);
    const maxBytes = Math.max(1 * MB, Number(opts.maxBytes) || 120 * 1000 * 1000);
    const start = now();
    const endAt = start + durationMs;
    let totalBytes = 0;
    let edgeMeta = null;
    const errors = [];
    const samples = [];

    function buildUrl() {
      const params = { t: Date.now(), r: nonce() };
      if (opts.bytesParam) params[opts.bytesParam] = opts.bytes;
      return addQuery(url, params);
    }

    function snapshot() {
      const t = now() - start;
      const prev = samples.length ? samples[samples.length - 1] : { t: 0, bytes: 0 };
      const dt = Math.max((t - prev.t) / 1000, 0.001);
      const mbps = ((totalBytes - prev.bytes) * 8 / 1e6) / dt;
      samples.push({ t: t, bytes: totalBytes });
      if (typeof onProgress === 'function') {
        try { onProgress({ mbps: Math.max(0, mbps), bytes: totalBytes, elapsedMs: t }); } catch (_) {}
      }
    }

    const timer = setInterval(function () { if (!run.aborted) snapshot(); }, 200);
    try {
      while (!run.aborted && now() < endAt && totalBytes < maxBytes) {
        const req = makeRequest(run, opts.timeoutMs);
        try {
          const res = await fetch(buildUrl(), {
            method: 'GET', cache: 'no-store', credentials: 'omit', mode: 'cors', signal: req.signal,
          });
          if (!res.ok) throw httpError(res.status);
          if (!edgeMeta) edgeMeta = edgeMetaFromResponse(res.headers);
          if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            try {
              while (true) {
                if (run.aborted || now() >= endAt || totalBytes >= maxBytes) {
                  try { await reader.cancel(); } catch (_) {}
                  break;
                }
                const chunk = await reader.read();
                if (chunk.done) break;
                if (chunk.value && chunk.value.byteLength) totalBytes += chunk.value.byteLength;
              }
            } finally {
              try { reader.releaseLock(); } catch (_) {}
            }
          } else {
            const buf = await res.arrayBuffer();
            totalBytes += buf.byteLength || 0;
          }
        } catch (e) {
          if (run.aborted || now() >= endAt || totalBytes >= maxBytes) break;
          const err = normalizeError(e, req);
          if (errors.length < 6) errors.push(err);
          await sleep(150, run.signal);
        } finally {
          req.cleanup();
        }
      }
    } finally {
      clearInterval(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    }

    const elapsedMs = Math.max(1, now() - start);
    if (parentAborted || (run.aborted && !totalBytes)) {
      return { ok: false, aborted: true, mbps: 0, bytes: totalBytes, seconds: round(elapsedMs / 1000, 3), errors: errors };
    }
    if (!totalBytes) {
      if (!errors.length) errors.push({ code: 'LOCAL_DOWNLOAD_FAILED', message: 'No bytes received from local/BDIX URL' });
      return { ok: false, aborted: false, mbps: 0, bytes: 0, seconds: round(elapsedMs / 1000, 3), errors: errors };
    }

    let warmSample = null;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].t >= warmupMs) { warmSample = samples[i]; break; }
    }
    const warmT = warmSample ? warmSample.t : 0;
    const warmBytes = warmSample ? warmSample.bytes : 0;
    const steadyBytes = Math.max(0, totalBytes - warmBytes);
    const steadyMs = Math.max(1, elapsedMs - warmT);
    const steadyMbps = steadyBytes > 0 ? (steadyBytes * 8 / 1e6) / (steadyMs / 1000) : ((totalBytes * 8 / 1e6) / (elapsedMs / 1000));
    return {
      ok: true,
      aborted: false,
      mbps: round(steadyMbps, 2),
      bytes: totalBytes,
      seconds: round(elapsedMs / 1000, 3),
      edgeMeta: edgeMeta,
      errors: errors,
    };
  }

  // ---------------------------------------------------------------------------
  // Summary note (Bengali + English, honest about international routing)
  // ---------------------------------------------------------------------------
  function buildNote(server, result) {
    const place = server ? (server.label || 'International edge') : 'International edge';
    const region = server && server.countryName ? server.countryName : (server && server.region ? server.region : 'APAC/International');
    const warnPreferred = server && server.colo && server.preferredColoHit === false
      ? ' আপনার ISP এই টেস্টটি ' + server.colo + ' PoP-এ রাউট করেছে (SIN/APAC নয়); তবুও এটি আন্তর্জাতিক রাউটিং, লোকাল ক্যাশ নয়।'
      : '';
    const bn = 'এই ফলাফল আন্তর্জাতিক রাউটিং (' + place + ' • ' + region + ') ধরে মাপা হয়েছে — BDIX/লোকাল ক্যাশ বা ISP-হোয়াইটলিস্টেড CDN স্পিড নয়।' + warnPreferred;
    const en = 'Measured over international routing via ' + place + '. Not BDIX/local cache or ISP-whitelisted CDN speed.';
    return { bn: bn, en: en, text: bn + '\n' + en };
  }

  // ---------------------------------------------------------------------------
  // Main run
  // ---------------------------------------------------------------------------
  function normalizeConfig(userCfg) {
    const cfg = Object.assign({}, DEFAULTS, userCfg || {});
    cfg.pingSamples = clamp(cfg.pingSamples, 5, 30);
    cfg.pingWarmup = clamp(cfg.pingWarmup, 0, 10);
    cfg.pingIntervalMs = clamp(cfg.pingIntervalMs, 0, 1000);
    cfg.pingTimeoutMs = clamp(cfg.pingTimeoutMs, 500, 10000);
    cfg.downloadStreams = clamp(cfg.downloadStreams, 1, 8);
    cfg.downloadDurationMs = clamp(cfg.downloadDurationMs, 2000, 30000);
    cfg.downloadWarmupMs = clamp(cfg.downloadWarmupMs, 0, 5000);
    cfg.uploadCalibrationBytes = clamp(cfg.uploadCalibrationBytes, 256 * 1024, 8 * MB);
    cfg.endpoints = Array.isArray(cfg.endpoints) && cfg.endpoints.length ? cfg.endpoints : builtinEndpoints();
    return cfg;
  }

  function createSpeedTest(options) {
    const baseConfig = Object.assign({}, options || {});
    let activeRun = null;
    let listening = false;

    return {
      get running() { return !!(activeRun && !activeRun.done); },

      stop: function () {
        if (activeRun && !activeRun.done) activeRun.ctx.abort('user');
      },

      run: async function (overrides, onEvent) {
        if (activeRun && !activeRun.done) {
          throw makeError('ALREADY_RUNNING', 'A test is already running');
        }
        const cfg = normalizeConfig(Object.assign({}, baseConfig, overrides || {}));
        if (typeof onEvent === 'function') listening = true;
        const emit = function (evt) {
          if (typeof onEvent !== 'function') return;
          try { onEvent(evt); } catch (e) { console.warn('[FRSpeedTest] listener error', e); }
        };

        const ctx = createRunContext();
        const runHandle = { ctx: ctx, done: false };
        activeRun = runHandle;

        const startedAt = Date.now();
        const t0 = now();
        const result = {
          ok: false,
          partial: false,
          aborted: false,
          startedAt: startedAt,
          finishedAt: null,
          durationMs: 0,
          server: null,
          ping: null,
          download: null,
          upload: null,
          errors: [],
          phases: {},
          edgeMeta: null,
          note: '',
          label: 'Measured',
          settings: {
            pingSamples: cfg.pingSamples,
            pingWarmup: cfg.pingWarmup,
            downloadStreams: cfg.downloadStreams,
            downloadDurationMs: cfg.downloadDurationMs,
            downloadWarmupMs: cfg.downloadWarmupMs,
            uploadCalibrationBytes: cfg.uploadCalibrationBytes,
          },
        };

        const endpoints = cfg.endpoints.filter(Boolean);
        let selected = null;
        let pingResult = null;
        let server = null;

        try {
          emit({ type: 'start', at: startedAt, settings: result.settings, endpoints: endpoints.map(function (e) { return { id: e.id, label: e.label }; }) });

          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const err = { code: 'OFFLINE', message: 'Device reports no internet connection' };
            result.errors.push(err);
            throw makeError('OFFLINE', err.message);
          }
          if (!endpoints.length) {
            const err = { code: 'NO_ENDPOINT', message: 'No test endpoint configured' };
            result.errors.push(err);
            throw makeError('NO_ENDPOINT', err.message);
          }

          // ---------------- Ping ----------------
          for (let i = 0; i < endpoints.length; i++) {
            const ep = endpoints[i];
            if (ctx.aborted) break;
            const r = await measurePingEndpoint(ep, cfg, ctx, emit);
            if (r.ok) {
              selected = ep;
              pingResult = r;
              break;
            }
            (r.errors || []).slice(0, 2).forEach(function (e) {
              result.errors.push(Object.assign({ phase: 'ping', endpointId: ep.id }, e));
            });
          }
          if (pingResult && pingResult.ok) {
            server = pingResult.server;
            result.server = server;
            result.ping = pingResult.ping;
            result.phases.ping = { ok: true, endpointId: pingResult.endpointId };
            emit({ type: 'server', server: server, ping: result.ping });
          } else {
            result.phases.ping = { ok: false };
            if (!ctx.aborted) {
              if (!result.errors.length) result.errors.push({ phase: 'ping', code: 'NO_ENDPOINT', message: 'All endpoints failed' });
            }
          }

          if (ctx.aborted) throw makeError('ABORTED', 'Cancelled by user');

          // ---------------- Download ----------------
          if (pingResult && pingResult.ok) {
            const dlCandidates = [];
            if (selected && selected.supportsDownload !== false) dlCandidates.push(selected);
            endpoints.forEach(function (ep) {
              if (dlCandidates.indexOf(ep) < 0 && ep.supportsDownload !== false) dlCandidates.push(ep);
            });
            let dlDone = false;
            for (let i = 0; i < dlCandidates.length; i++) {
              if (ctx.aborted) break;
              const ep = dlCandidates[i];
              if (i > 0) {
                emit({ type: 'phase', phase: 'download', status: 'fallback', endpointId: ep.id, endpoint: ep.label });
              }
              const r = await measureDownloadEndpoint(ep, cfg, ctx, emit);
              if (r.ok) {
                result.download = r.download;
                result.phases.download = { ok: true, endpointId: ep.id, partial: !!r.partial };
                (r.errors || []).slice(0, 3).forEach(function (e) {
                  result.errors.push(Object.assign({ phase: 'download', endpointId: ep.id }, e));
                });
                dlDone = true;
                break;
              }
              (r.errors || []).slice(0, 2).forEach(function (e) {
                result.errors.push(Object.assign({ phase: 'download', endpointId: ep.id }, e));
              });
            }
            if (!dlDone) result.phases.download = { ok: false };
          } else {
            result.phases.download = { ok: false, skipped: true };
          }

          if (ctx.aborted) throw makeError('ABORTED', 'Cancelled by user');

          // ---------------- Upload ----------------
          if (pingResult && pingResult.ok) {
            const ulCandidates = [];
            if (selected && selected.supportsUpload && selected.uploadUrl) ulCandidates.push(selected);
            endpoints.forEach(function (ep) {
              if (ep.supportsUpload && ep.uploadUrl && ulCandidates.indexOf(ep) < 0) ulCandidates.push(ep);
            });
            if (!ulCandidates.length) {
              result.phases.upload = { ok: false, unsupported: true };
              result.errors.push({ phase: 'upload', code: 'UPLOAD_UNSUPPORTED', message: 'No upload-capable endpoint configured' });
            } else {
              let ulDone = false;
              for (let i = 0; i < ulCandidates.length; i++) {
                if (ctx.aborted) break;
                const ep = ulCandidates[i];
                if (i > 0) {
                  emit({ type: 'phase', phase: 'upload', status: 'fallback', endpointId: ep.id, endpoint: ep.label });
                }
                const r = await measureUploadEndpoint(ep, cfg, ctx, emit);
                if (r.ok) {
                  result.upload = r.upload;
                  result.phases.upload = { ok: true, endpointId: ep.id, partial: !!r.partial };
                  (r.errors || []).slice(0, 3).forEach(function (e) {
                    result.errors.push(Object.assign({ phase: 'upload', endpointId: ep.id }, e));
                  });
                  ulDone = true;
                  break;
                }
                (r.errors || []).slice(0, 2).forEach(function (e) {
                  result.errors.push(Object.assign({ phase: 'upload', endpointId: ep.id }, e));
                });
              }
              if (!ulDone) result.phases.upload = { ok: false };
            }
          } else {
            result.phases.upload = { ok: false, skipped: true };
          }
        } catch (e) {
          if (ctx.aborted || (e && e.code === 'ABORTED')) {
            result.aborted = true;
            result.errors.push({ code: 'ABORTED', message: 'Cancelled by user' });
          } else {
            const err = normalizeError(e, null);
            result.errors.push(err);
          }
        } finally {
          const pingOk = !!(result.ping && result.ping.ok !== false);
          const dlOk = !!(result.download && result.download.ok !== false);
          const ulOk = !!(result.upload && result.upload.ok !== false);
          result.aborted = !!ctx.aborted;
          if (result.aborted && !result.errors.some(function (err) { return err.code === 'ABORTED'; })) {
            result.errors.push({ code: 'ABORTED', message: 'Cancelled by user' });
          }
          result.ok = pingOk && (dlOk || ulOk) && !result.aborted;
          result.partial = result.ok && !(dlOk && ulOk);
          result.finishedAt = Date.now();
          result.durationMs = Math.round(now() - t0);
          result.server = result.server || (selected ? describeServer(selected, null, null) : null);
          result.edgeMeta = result.edgeMeta || (result.download && result.download.edgeMeta) || null;
          const note = buildNote(result.server, result);
          result.note = note.text;
          result.noteBn = note.bn;
          result.noteEn = note.en;
          result.endpointId = selected ? selected.id : null;
          result.endpointLabel = selected ? selected.label : null;
          result.endpoints = endpoints.map(function (e) { return { id: e.id, label: e.label }; });

          runHandle.done = true;
          if (activeRun === runHandle) activeRun = null;
          emit({ type: 'done', result: result });
        }
        return result;
      },
    };
  }

  return {
    version: '1.0.0',
    DEFAULTS: DEFAULTS,
    COLO_INFO: COLO_INFO,
    builtinEndpoints: builtinEndpoints,
    selfHostedEndpoint: selfHostedEndpoint,
    customEndpoint: customEndpoint,
    createSpeedTest: createSpeedTest,
    probeLocalDownload: probeLocalDownload,
    describeServer: describeServer,
    parseTrace: parseTrace,
    _internals: {
      addQuery: addQuery,
      pickUploadPlan: pickUploadPlan,
      computeWindowMbps: computeWindowMbps,
      normalizeError: normalizeError,
      measureLoadedLatencyBurst: measureLoadedLatencyBurst,
    },
  };
});
