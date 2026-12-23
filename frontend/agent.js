/**
 * FR Agent — on-device, on-demand chat assistant
 * ------------------------------------------------------------
 * Lightweight deterministic command router written in vanilla JS.
 *
 *  - Everything runs locally in the WebView. No chat text is sent anywhere.
 *  - No background work and no automatic tests: a speed test starts only
 *    when the user explicitly asks for it (or taps Start Test).
 *  - Answers always separate Measured values from Inferred diagnostics and
 *    never claim to measure ONU optical power, charger voltage or PPPoE state.
 *
 * Host bridge (window.FRAgentHost) is provided by app.js:
 *   snapshot(), runTest(), stop(), setPackage(mbps), copyReport(), report()
 */
(function () {
  'use strict';

  const MAX_MESSAGES = 60;
  const MAX_INPUT = 300;

  const ui = {
    pendingRun: false,
    lastLang: 'bn',
  };

  let els = null;

  // ---------------------------------------------------------------------------
  // Element access + message rendering
  // ---------------------------------------------------------------------------
  function $(id) {
    return document.getElementById(id);
  }

  function addMsg(role, text) {
    if (!els || !els.chat) return;
    const isUser = role === 'user';
    const row = document.createElement('div');
    row.className = `agent-msg ${isUser ? 'user' : 'bot'}`;

    const who = document.createElement('span');
    who.className = 'agent-who';
    who.textContent = isUser ? (ui.lastLang === 'en' ? 'You' : 'আপনি') : 'FR Agent';

    const bubble = document.createElement('div');
    bubble.className = 'agent-bubble';
    bubble.textContent = String(text == null ? '' : text);

    row.appendChild(who);
    row.appendChild(bubble);
    els.chat.appendChild(row);

    while (els.chat.children.length > MAX_MESSAGES) {
      els.chat.removeChild(els.chat.firstElementChild);
    }
    els.chat.scrollTop = els.chat.scrollHeight;
  }

  function setLive(label) {
    if (!els || !els.live || !els.liveText) return;
    if (!label) {
      els.live.hidden = true;
      els.liveText.textContent = '';
      return;
    }
    els.live.hidden = false;
    els.liveText.textContent = String(label);
  }

  function syncControls() {
    if (!els || !els.suggestions) return;
    const snap = safeSnapshot();
    const busy = !!(snap && snap.busy) || ui.pendingRun;
    const hasResult = !!(snap && snap.hasResult);
    const chips = els.suggestions.querySelectorAll('button[data-agent-cmd]');
    for (let i = 0; i < chips.length; i += 1) {
      const btn = chips[i];
      const need = btn.getAttribute('data-needs') || 'any';
      let disabled = false;
      if (need === 'idle') disabled = busy;
      else if (need === 'busy') disabled = !busy;
      else if (need === 'result') disabled = busy || !hasResult;
      btn.disabled = disabled;
    }
  }

  // ---------------------------------------------------------------------------
  // Host access (all guarded so the agent never crashes the main app)
  // ---------------------------------------------------------------------------
  function safeSnapshot() {
    try {
      if (window.FRAgentHost && typeof window.FRAgentHost.snapshot === 'function') {
        return window.FRAgentHost.snapshot() || null;
      }
    } catch (err) {
      console.warn('[FR Agent] snapshot failed', err);
    }
    return null;
  }

  function hostStop() {
    try {
      if (window.FRAgentHost && typeof window.FRAgentHost.stop === 'function') {
        return !!window.FRAgentHost.stop();
      }
    } catch (err) {
      console.warn('[FR Agent] stop failed', err);
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Text helpers
  // ---------------------------------------------------------------------------
  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function hasNum(v) {
    return toNum(v) !== null;
  }

  function fmt(v, digits) {
    const n = toNum(v);
    if (n === null) return '—';
    return n.toFixed(digits == null ? 2 : digits);
  }

  function fmtC(v, digits) {
    const n = toNum(v);
    if (n === null) return '—';
    return n.toFixed(digits == null ? 1 : digits).replace(/\.0+$/, '');
  }

  function normalizeDigits(s) {
    return String(s || '').replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - 0x09E6));
  }

  function detectLang(raw, normalized) {
    if (/[\u0980-\u09FF]/.test(raw)) return 'bn';
    const banglish = /\b(?:koro|kor|koren|kore|chalu|chalao|chalai|dao|daw|ami|amar|koto|kemon|keno|kivabe|kibhabe|bondho|bandho|thamao|thamaw|bolo|dekhaw|dekhao|dekhi|hoyeche|hoyni|ekta|ekbar|abar|onek|kom|valo|bhalo|kharap|somossa|shomosha|bujhte|bujhi|bujhlam|bujhao|kothay|kobe|kichu|cholo|chol|sahajjo|sahayta|paro|dibo|dao)\b/i;
    return banglish.test(normalized) ? 'bn' : 'en';
  }

  // ---------------------------------------------------------------------------
  // Static / state-dependent responses
  // ---------------------------------------------------------------------------
  function welcomeText(lang) {
    if (lang === 'en') {
      return '👋 I\'m FR Agent — on-device and on-demand inside this app. ' +
        'Type “run speed test” to start a test; “result”, “explain”, “package 100”, “copy report”, “stop” also work. ' +
        'No chat data leaves this device, and I never start anything by myself.';
    }
    return '👋 আমি FR Agent — এই অ্যাপেই অন-ডিমান্ড চলে। ' +
      '“speed test করো” / “run speed test” লিখলে টেস্ট শুরু করব; “result”, “explain”, “package 100”, “copy report”, “stop” — যেকোনোটা লিখুন। ' +
      'কোনো চ্যাট ডেটা কোথাও যায় না, আর আমি নিজে থেকে কিছু চালাই না।';
  }

  function helpText(lang) {
    if (lang === 'en') {
      return [
        '🤖 FR Agent — on-device & on-demand:',
        '• “run speed test” / “স্পিড টেস্ট করো”',
        '• “result” / “রেজাল্ট”',
        '• “explain” / “কেন slow”',
        '• “package 100” / “প্যাকেজ ১০০”',
        '• “copy report” / “রিপোর্ট কপি”',
        '• “my isp” / “আমার isp”',
        '• “stop” / “থামাও”',
        'ℹ️ Chat data never leaves this device; no background tests or polling.',
      ].join('\n');
    }
    return [
      '🤖 FR Agent — on-device, শুধু আপনি বললে চলে:',
      '• “স্পিড টেস্ট করো” / “run speed test”',
      '• “রেজাল্ট” / “result”',
      '• “explain” / “কেন slow”',
      '• “প্যাকেজ ১০০” / “package 100”',
      '• “রিপোর্ট কপি” / “copy report”',
      '• “আমার isp” / “my isp”',
      '• “stop” / “থামাও”',
      'ℹ️ চ্যাট ডেটা কোথাও পাঠানো হয় না; কোনো ব্যাকগ্রাউন্ড টেস্ট বা polling নেই।',
    ].join('\n');
  }

  function greetingReply(lang) {
    if (lang === 'en') {
      return '👋 Hello! I\'m FR Agent and I work on-device. Say “run speed test” for an on-demand test, or “help” for commands.';
    }
    return '👋 হ্যালো! আমি FR Agent — এই ডিভাইসেই কাজ করি। অন-ডিমান্ড টেস্টের জন্য “speed test করো” লিখুন, কমান্ড দেখতে “help”।';
  }

  function thanksReply(lang) {
    return lang === 'en'
      ? '🙂 You\'re welcome! Tell me whenever you need another check.'
      : '🙂 স্বাগতম! আর কিছু দরকার হলে বলুন।';
  }

  function noResultText(lang) {
    return lang === 'en'
      ? 'No test result yet. Type “run speed test” or tap Start Test above — network requests happen only when you ask.'
      : 'এখনো কোনো টেস্টের ফলাফল নেই। “speed test করো” লিখুন অথবা উপরের Start Test চাপুন — শুধু তখনই নেটওয়ার্কে রিকোয়েস্ট যাবে।';
  }

  function busyText(lang) {
    return lang === 'en'
      ? '⏳ A test is already running. Wait for it to finish, or type “stop”.'
      : '⏳ একটা টেস্ট এখনো চলছে। শেষ হওয়া পর্যন্ত অপেক্ষা করুন, অথবা “stop” লিখুন।';
  }

  function busyNoResultText(lang) {
    return lang === 'en'
      ? '⏳ The test is still running — the result will be ready when it finishes. Type “stop” to cancel.'
      : '⏳ টেস্ট এখনো চলছে — শেষ হলেই ফলাফল পাওয়া যাবে। বাতিল করতে “stop” লিখুন।';
  }

  function startText(lang) {
    return lang === 'en'
      ? '▶ Starting an on-demand speed test — network requests begin now. I\'ll report the measured result when it finishes.'
      : '▶ On-demand speed test শুরু করছি — এখনই নেটওয়ার্কে রিকোয়েস্ট যাবে। শেষ হলে Measured ফলাফল দেব।';
  }

  function startLiveText(lang) {
    return lang === 'en' ? '▶ On-demand test running…' : '▶ On-demand টেস্ট চলছে…';
  }

  function abortedText(lang) {
    return lang === 'en'
      ? '⏹ Test cancelled — no complete result was produced.'
      : '⏹ টেস্ট বাতিল হয়েছে — সম্পূর্ণ ফলাফল তৈরি হয়নি।';
  }

  function noEndpointText(lang) {
    return lang === 'en'
      ? 'No endpoint is configured. Open Settings and choose a valid mode/URL, then try again.'
      : 'কোনো endpoint সেট নেই — Settings খুলে mode/URL ঠিক করুন, তারপর আবার চেষ্টা করুন।';
  }

  function libMissingText(lang) {
    return lang === 'en'
      ? 'The test libraries did not load. Reload the page and try again.'
      : 'টেস্ট লাইব্রেরি লোড হয়নি — পেজ রিলোড করে আবার চেষ্টা করুন।';
  }

  function hostMissingText(lang) {
    return lang === 'en'
      ? 'The agent bridge isn\'t ready yet. Reload the app and try again.'
      : 'Agent bridge এখনো তৈরি হয়নি — অ্যাপ রিলোড করে আবার চেষ্টা করুন।';
  }

  function runFailedText(lang) {
    return lang === 'en'
      ? '⚠️ The test could not start. Check Settings and try again.'
      : '⚠️ টেস্ট শুরু করা যায়নি — Settings চেক করে আবার চেষ্টা করুন।';
  }

  function unknownText(lang) {
    if (lang === 'en') {
      return 'I didn\'t catch that 🤔 — type “help” for commands, e.g. “run speed test”, “result”, “explain”, “package 100”, “stop”.';
    }
    return 'বুঝিনি 🤔 — “help” লিখলে কমান্ড দেখাব। যেমন: “speed test করো”, “result”, “explain”, “package 100”, “stop”।';
  }

  // ---------------------------------------------------------------------------
  // Result / diagnostics formatting (Measured vs Inferred kept explicit)
  // ---------------------------------------------------------------------------
  function resultText(snap, lang) {
    const bn = lang !== 'en';
    if (!snap || !snap.hasResult || !snap.result) return noResultText(lang);

    const r = snap.result;
    const ping = snap.ping || {};
    const dl = snap.download || {};
    const ul = snap.upload || {};
    const phases = r.phases || {};
    const pingOk = !!(phases.ping && phases.ping.ok);
    const dlOk = !!(phases.download && phases.download.ok);
    const ulOk = !!(phases.upload && phases.upload.ok);
    const lines = [];

    if (r.aborted) {
      lines.push(bn ? '⏹ FR ISP Test — টেস্ট বাতিল হয়েছে (অসম্পূর্ণ ফলাফল)' : '⏹ FR ISP Test — test cancelled (partial result)');
    } else if (r.ok) {
      lines.push(bn ? '✅ FR ISP Test — Measured ফলাফল' : '✅ FR ISP Test — Measured result');
    } else {
      lines.push(bn ? '⚠️ FR ISP Test — টেস্টে সমস্যা (যা মাপা গেছে)' : '⚠️ FR ISP Test — test had issues (measured parts)');
    }

    const sv = snap.server;
    if (sv) {
      const edge = [sv.colo, sv.city, sv.countryName || sv.country].filter(Boolean).join(' • ');
      let line = `🛰️ ${sv.label || sv.provider || 'International edge'}${edge ? ' — ' + edge : ''}`;
      if (sv.preferredColoHit === false) {
        line += bn ? ' (preferred SIN edge নয়)' : ' (non-preferred SIN edge)';
      }
      lines.push(line);
    }
    if (snap.isp && snap.isp !== '—') lines.push(`🏢 ISP: ${snap.isp}`);

    if (hasNum(dl.mbps)) {
      const peak = hasNum(dl.peakMbps) ? ` (peak ${fmt(dl.peakMbps, 2)})` : '';
      const incomplete = dlOk ? '' : (bn ? ' — অসম্পূর্ণ' : ' — incomplete');
      lines.push(`⬇️ Download: ${fmt(dl.mbps, 2)} Mbps${peak}${incomplete}`);
    } else {
      lines.push(bn ? '⬇️ Download: — (মাপা যায়নি)' : '⬇️ Download: — (not measured)');
    }

    if (hasNum(ul.mbps)) {
      const incomplete = ulOk ? '' : (bn ? ' — অসম্পূর্ণ' : ' — incomplete');
      lines.push(`⬆️ Upload: ${fmt(ul.mbps, 2)} Mbps${incomplete}`);
    } else if (snap.uploadUnsupported) {
      lines.push(bn ? '⬆️ Upload: — (endpoint upload সাপোর্ট করে না)' : '⬆️ Upload: — (endpoint does not support upload)');
    } else if (snap.uploadSkipped) {
      lines.push(bn ? '⬆️ Upload: — (চালানো হয়নি)' : '⬆️ Upload: — (skipped)');
    } else {
      lines.push(bn ? '⬆️ Upload: — (মাপা যায়নি)' : '⬆️ Upload: — (not measured)');
    }

    if (hasNum(ping.avgMs)) {
      const minMax = hasNum(ping.minMs) && hasNum(ping.maxMs)
        ? ` (min ${fmt(ping.minMs, 1)} / max ${fmt(ping.maxMs, 1)})`
        : '';
      lines.push(`📶 Ping: ${fmt(ping.avgMs, 1)} ms avg${minMax}${pingOk ? '' : (bn ? ' — অসম্পূর্ণ' : ' — incomplete')}`);
      const jit = hasNum(ping.jitterMs) ? `${fmt(ping.jitterMs, 1)} ms` : '—';
      const loss = hasNum(ping.lossPercent) ? `${fmt(ping.lossPercent, 1)}%` : '—';
      const recv = hasNum(ping.received) && hasNum(ping.sent) ? ` (${ping.received}/${ping.sent})` : '';
      lines.push(`📉 Jitter / Loss: ${jit} / ${loss}${recv}`);
    } else {
      lines.push(bn ? '📶 Ping: — (মাপা যায়নি)' : '📶 Ping: — (not measured)');
    }

    if (snap.bloat) {
      const b = snap.bloat;
      lines.push(`📈 Bufferbloat: +${fmtC(b.delta, 1)} ms (grade ${b.grade}; ${fmtC(b.idle, 1)} → ${fmtC(b.loaded, 1)} ms)`);
    } else if (!r.aborted) {
      lines.push(bn ? '📈 Bufferbloat: — (loaded-latency probe পাওয়া যায়নি)' : '📈 Bufferbloat: — (loaded-latency probe unavailable)');
    }

    const local = snap.localBaseline;
    if (local && local.ok && hasNum(local.mbps)) {
      lines.push(`🏠 Local / BDIX baseline: ${fmt(local.mbps, 2)} Mbps${bn ? ' (single-stream, আলাদা probe)' : ' (separate single-stream probe)'}`);
    }
    const lh = snap.localHop;
    if (lh && lh.gatewayIp) {
      const reach = lh.gatewayReachable ? (bn ? 'reachable' : 'reachable') : (bn ? 'unreachable' : 'unreachable');
      const stat = hasNum(lh.avgMs)
        ? ` • ${fmt(lh.avgMs, 1)} ms • loss ${fmt(lh.lossPercent, 1)}%`
        : '';
      lines.push(`🚪 Gateway (${lh.gatewayIp}): ${reach}${stat}`);
    }

    const pc = snap.packageCheck;
    if (hasNum(snap.packageMbps) && snap.packageMbps > 0) {
      if (pc && hasNum(pc.ratioPct)) {
        lines.push(`📦 Package ${fmtC(snap.packageMbps, 1)} Mbps → ${fmtC(pc.ratioPct, 1)}%${pc.headline ? ' • ' + pc.headline : ''}`);
      } else {
        lines.push(`📦 Package: ${fmtC(snap.packageMbps, 1)} Mbps`);
      }
    } else if (pc && pc.headline) {
      lines.push(`📦 ${pc.headline}${pc.detail ? ' — ' + pc.detail : ''}`);
    }

    if (snap.verdict && snap.verdict.text) {
      const icon = snap.verdict.state === 'ok' ? '✅' : snap.verdict.state === 'bad' ? '⚠️' : 'ℹ️';
      lines.push(`${icon} ${bn ? 'সারসংক্ষেপ' : 'Verdict'}: ${snap.verdict.text}`);
    }

    lines.push('');
    lines.push(bn
      ? 'ℹ️ Measured = ping/throughput/loss/timing; সম্ভাব্য কারণ Inferred। ONU optical power, charger voltage, PPPoE state মাপা যায় না।'
      : 'ℹ️ Measured = ping/throughput/loss/timing; probable causes are Inferred. ONU optical power, charger voltage and PPPoE state are not measured.');
    lines.push(bn
      ? '🧠 সম্ভাব্য কারণ জানতে লিখুন: “explain”'
      : '🧠 For probable causes type: “explain”');
    return lines.join('\n');
  }

  function explainText(snap, lang) {
    const bn = lang !== 'en';
    if (!snap || !snap.hasResult) return noResultText(lang);

    const lines = [];
    const v = snap.verdict;
    lines.push(bn
      ? `🧠 বিশ্লেষণ${v && v.text ? ': ' + v.text : ''}`
      : `🧠 Analysis${v && v.text ? ': ' + v.text : ''}`);

    const parts = [];
    if (snap.download && hasNum(snap.download.mbps)) parts.push(`↓ ${fmt(snap.download.mbps, 2)} Mbps`);
    if (snap.upload && hasNum(snap.upload.mbps)) parts.push(`↑ ${fmt(snap.upload.mbps, 2)} Mbps`);
    if (snap.ping && hasNum(snap.ping.avgMs)) parts.push(`ping ${fmt(snap.ping.avgMs, 1)} ms`);
    if (snap.ping && hasNum(snap.ping.lossPercent)) parts.push(`loss ${fmt(snap.ping.lossPercent, 1)}%`);
    if (snap.bloat) parts.push(`bufferbloat +${fmtC(snap.bloat.delta, 1)} ms`);
    if (parts.length) lines.push(`📊 Measured: ${parts.join(' • ')}`);
    lines.push('');

    const diags = snap.diagnostics || [];
    if (!diags.length) {
      lines.push(bn
        ? 'এই রানে আলাদা logical diagnostic তৈরি হয়নি।'
        : 'No logical diagnostics were generated for this run.');
    } else {
      diags.forEach((d) => {
        const icon = d.severity === 'bad' ? '🔴'
          : d.severity === 'warn' ? '🟠'
            : d.severity === 'info' ? '⚪' : '🟢';
        lines.push(`${icon} ${d.title || 'Diagnostic'} — ${d.label || d.severity || 'info'}`);
        if (d.summary) lines.push(d.summary);
      });
    }

    lines.push('');
    lines.push(bn
      ? 'ℹ️ সীমা: Ping, throughput, loss ও লিংক ইভেন্ট Measured; সম্ভাব্য কারণ (Wi-Fi/ক্যাবল/রাউটার/পাওয়ার) Inferred। ONU optical power, charger voltage, PPPoE state ও WAN counter এই অ্যাপ মাপে না।'
      : 'ℹ️ Limits: ping, throughput, loss and link events are Measured; probable causes (Wi-Fi/cable/router/power) are Inferred. ONU optical power, charger voltage, PPPoE state and WAN counters are not measurable by this app.');
    return lines.join('\n');
  }

  function ispText(snap, lang) {
    const bn = lang !== 'en';
    if (!snap) return hostMissingText(lang);
    const lines = [];
    lines.push(`🏢 ISP / ASN: ${snap.isp || '—'}`);

    const pi = snap.publicInfo;
    if (pi && pi.ip) {
      const place = [pi.city, pi.country].filter(Boolean).join(', ');
      lines.push(`🌐 ${bn ? 'পাবলিক IP' : 'Public IP'}: ${pi.ip}${place ? ' • ' + place : ''}`);
    }

    const sv = snap.server;
    if (sv) {
      const detail = [sv.label || sv.provider, sv.colo, sv.city, sv.countryName || sv.country].filter(Boolean).join(' • ');
      lines.push(`🛰️ ${bn ? 'এজ / সার্ভার' : 'Edge / server'}: ${detail || '—'}`);
      if (sv.isApac === false) {
        lines.push(bn ? '🛣️ রুট: International (APAC-এর বাইরে)' : '🛣️ Route: International (outside APAC)');
      }
    }

    if (snap.settings) {
      lines.push(`⚙️ ${bn ? 'মোড' : 'Mode'}: ${snap.settings.mode} • ${snap.settings.streams} streams • ${snap.settings.durationSec}s download`);
    }

    if (snap.hasResult) {
      const bits = [];
      if (snap.download && hasNum(snap.download.mbps)) bits.push(`↓ ${fmt(snap.download.mbps, 2)} Mbps`);
      if (snap.upload && hasNum(snap.upload.mbps)) bits.push(`↑ ${fmt(snap.upload.mbps, 2)} Mbps`);
      if (snap.ping && hasNum(snap.ping.avgMs)) bits.push(`ping ${fmt(snap.ping.avgMs, 1)} ms`);
      if (bits.length) lines.push(`📊 ${bn ? 'শেষ ফলাফল' : 'Last result'}: ${bits.join(' • ')}`);
    } else if (!snap.busy) {
      lines.push(bn
        ? 'ℹ️ ISP/সার্ভার তথ্য টেস্ট শেষে বা public IP lookup হলে আসবে।'
        : 'ℹ️ ISP/server details fill in after a test or public-IP lookup.');
    }

    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Command router
  // ---------------------------------------------------------------------------
  async function route(rawUserText) {
    const raw = String(rawUserText || '').trim().slice(0, MAX_INPUT);
    const norm = normalizeDigits(raw).toLowerCase().replace(/\s+/g, ' ').trim();
    const lang = detectLang(raw, norm);
    ui.lastLang = lang;
    const snap = safeSnapshot();
    const host = window.FRAgentHost;

    // 1) Stop / cancel the active test
    if (/\b(?:stop|cancel|abort|halt)\b/.test(norm) || /বাতিল|থামাও|থামান|বন্ধ\s*করো|স্টপ/.test(raw)) {
      const stopped = hostStop();
      if (stopped) {
        addMsg('bot', lang === 'en'
          ? '⏹ Stop sent — aborting the active requests…'
          : '⏹ Stop পাঠানো হয়েছে — চলতি রিকোয়েস্ট বাতিল হচ্ছে…');
      } else {
        addMsg('bot', lang === 'en'
          ? 'No test is running right now — nothing to stop.'
          : 'এখন কোনো টেস্ট চলছে না — থামানোর কিছু নেই।');
      }
      syncControls();
      return;
    }

    // 2) Set package speed (Mbps)
    let pkgMatch = norm.match(/\b(?:package|plan|pkg)\b(?:\s*(?:is|to|set|koro|kor|koren|kore|dao|de|daw|=|:))*\s*(\d+(?:\.\d+)?)/);
    if (!pkgMatch) pkgMatch = norm.match(/\b(\d+(?:\.\d+)?)\s*(?:mbps|mb)\s*(?:package|plan|pkg)\b/);
    if (!pkgMatch) pkgMatch = norm.match(/প্যাকেজ\s*(?:সেট\s*)?(?:করো\s*|কর\s*)?(\d+(?:\.\d+)?)/);
    if (!pkgMatch) pkgMatch = norm.match(/(\d+(?:\.\d+)?)\s*(?:এমবিপিএস|mbps|mb)\s*(?:প্যাকেজ|প্ল্যান)/);
    if (pkgMatch) {
      const n = Number(pkgMatch[1]);
      if (!Number.isFinite(n) || n <= 0 || n > 100000) {
        addMsg('bot', lang === 'en'
          ? 'Package speed must be a positive number in Mbps — e.g. “package 100”.'
          : 'প্যাকেজের স্পিড Mbps-এ ধনাত্মক সংখ্যা দিন — যেমন “package 100”।');
        return;
      }
      if (!host || typeof host.setPackage !== 'function') {
        addMsg('bot', hostMissingText(lang));
        return;
      }
      const res = host.setPackage(n);
      if (!res || !res.ok) {
        addMsg('bot', runFailedText(lang));
        return;
      }
      const fresh = safeSnapshot();
      const pc = (fresh && fresh.packageCheck) || res.packageCheck || null;
      const dl = fresh && fresh.download;
      let msg = lang === 'en'
        ? `📦 Package saved as ${fmtC(n, 1)} Mbps.`
        : `📦 প্যাকেজ ${fmtC(n, 1)} Mbps সেভ হয়েছে।`;
      if (dl && hasNum(dl.mbps) && pc && hasNum(pc.ratioPct)) {
        msg += '\n' + (lang === 'en'
          ? `Measured download ${fmt(dl.mbps, 2)} Mbps → ${fmtC(pc.ratioPct, 1)}% of package.`
          : `Measured download ${fmt(dl.mbps, 2)} Mbps → প্যাকেজের ${fmtC(pc.ratioPct, 1)}%।`);
        if (pc.headline) msg += '\n' + pc.headline + (pc.detail ? ' — ' + pc.detail : '');
      } else {
        msg += '\n' + (lang === 'en'
          ? `Say “run speed test” to compare against ${fmtC(n, 1)} Mbps.`
          : `“speed test করো” লিখলে ${fmtC(n, 1)} Mbps প্যাকেজের সাথে তুলনা দেখাব।`);
      }
      addMsg('bot', msg);
      return;
    }

    // 3) Copy report
    if (/\bcopy\b|\bclipboard\b/.test(norm) || /কপি|ক্লিপবোর্ড/.test(raw)) {
      if (snap && snap.busy && !snap.hasResult) {
        addMsg('bot', lang === 'en'
          ? '⏳ The test is still running — the report can be copied once it finishes.'
          : '⏳ টেস্ট এখনো চলছে — শেষ হলে রিপোর্ট কপি করা যাবে।');
        return;
      }
      if (!snap || !snap.hasResult) {
        addMsg('bot', noResultText(lang));
        return;
      }
      if (!host || typeof host.copyReport !== 'function') {
        addMsg('bot', hostMissingText(lang));
        return;
      }
      const ok = await host.copyReport();
      addMsg('bot', ok
        ? (lang === 'en' ? '📋 Report copied to clipboard ✓' : '📋 রিপোর্ট ক্লিপবোর্ডে কপি হয়েছে ✓')
        : (lang === 'en'
          ? 'Couldn\'t copy automatically — tap Copy Report below to show the report text.'
          : 'রিপোর্ট কপি করা যায়নি — নিচের Copy Report বাটনে চাপুন, টেক্সট দেখানো হবে।'));
      return;
    }

    // 4) Explain results / diagnostics
    if (
      /\b(?:explain|why|reason|analy[sz]e|diagnos(?:is|tics)?|details?|breakdown|problem|issue|bufferbloat|jitter|slow)\b/.test(norm) ||
      /\b(?:bujhao|bujhte|bujhi|bujhlam|keno|somossa|shomosha)\b/.test(norm) ||
      /কেন|ব্যাখ্যা|বিশ্লেষণ|কারণ|সমস্যা|ধীর|ডায়াগনস্টিক|বুঝাও|বুঝতে|বুঝি/.test(raw)
    ) {
      if (snap && snap.busy && !snap.hasResult) {
        addMsg('bot', busyNoResultText(lang));
        return;
      }
      if (!snap || !snap.hasResult) {
        addMsg('bot', noResultText(lang));
        return;
      }
      addMsg('bot', explainText(snap, lang));
      return;
    }

    // 5) Run an on-demand speed test
    const runPhrase = /\b(?:run|start|begin|do|take|check|measure|refresh)\b/.test(norm) ||
      /\b(?:chalu|chalao|chalai|koro|koren|kor|dao|daw|de)\b/.test(norm) ||
      /করো|কর|চালাও|চালান|চেক|মাপ|দেখ|শুরু|টেস্ট/.test(raw);
    const speedNoun = /\b(?:speed|speedtest|internet|net|connection|bandwidth|download|upload|ping|test|line|refresh)\b/.test(norm) ||
      /স্পিড|টেস্ট|ইন্টারনেট|নেট|কানেকশন|ডাউনলোড|আপলোড|পিং|রিফ্রেশ/.test(raw);
    const directRun =
      /\b(?:speed\s*test|speedtest|internet\s*test|net\s*test|full\s*refresh|refresh|(?:download|upload|internet|net|connection|ping)\s+(?:speed|test|check))\b/.test(norm) ||
      /স্পিড\s*টেস্ট|টেস্ট\s*(?:করো|কর|চালাও|চালান|দাও|হোক)|স্পিড\s*(?:চেক|মাপ|দেখ)|ইন্টারনেট\s*(?:টেস্ট|চেক)|(?:speed\s*)?test\s*(?:koro|kor|koren|kore|chalu|chalao|dao|de|daw)|speed\s*(?:check|dekhao|dekhi|dekho|measure)|test\s*(?:koro|kor|chalu|chalao|dao|daw)|full\s*refresh|রিফ্রেশ/.test(norm) ||
      /^(?:test|speed|go|check|চেক|চেক\s*করো?|টেস্ট)$/.test(norm);
    if (directRun || (runPhrase && speedNoun)) {
      if (!host || typeof host.runTest !== 'function') {
        addMsg('bot', hostMissingText(lang));
        return;
      }
      if ((snap && snap.busy) || ui.pendingRun) {
        addMsg('bot', busyText(lang));
        return;
      }

      ui.pendingRun = true;
      syncControls();
      addMsg('bot', startText(lang));
      setLive(startLiveText(lang));

      try {
        const out = await host.runTest();
        if (!out || out.started === false) {
          const reason = out && out.reason;
          if (reason === 'busy') addMsg('bot', busyText(lang));
          else if (reason === 'no-endpoints') addMsg('bot', noEndpointText(lang));
          else if (reason === 'libs') addMsg('bot', libMissingText(lang));
          else addMsg('bot', runFailedText(lang));
          return;
        }
        const finalSnap = out.snapshot || safeSnapshot();
        if (out.aborted) {
          addMsg('bot', finalSnap && finalSnap.hasResult ? resultText(finalSnap, lang) : abortedText(lang));
        } else {
          addMsg('bot', resultText(finalSnap, lang));
        }
      } catch (err) {
        console.error('[FR Agent] run failed', err);
        addMsg('bot', lang === 'en'
          ? '⚠️ The test stopped unexpectedly. Check Settings/network and try again.'
          : '⚠️ টেস্ট অপ্রত্যাশিতভাবে থেমে গেছে — Settings/নেটওয়ার্ক চেক করে আবার চেষ্টা করুন।');
      } finally {
        ui.pendingRun = false;
        setLive(null);
        syncControls();
      }
      return;
    }

    // 6) ISP / server / network info
    if (
      /\b(?:isp|asn|ip|server|edge|endpoint|route)\b/.test(norm) ||
      /\b(?:amar\s+isp|my\s+isp|kon\s+isp|server\s+kun)\b/.test(norm) ||
      /আইএসপি|সার্ভার|এন্ডপয়েন্ট|রাউট|আইপি/.test(raw)
    ) {
      addMsg('bot', ispText(snap, lang));
      return;
    }

    // 7) Status / last result
    if (
      /\b(?:result|results|status|summary|report|score|last|current|speed)\b/.test(norm) ||
      /\b(?:koto|result|status|summary)\b/.test(norm) ||
      /রেজাল্ট|ফলাফল|সারসংক্ষেপ|রিপোর্ট|স্ট্যাটাস|বর্তমান|শেষ|স্পিড|কত/.test(raw)
    ) {
      if (snap && snap.busy && !snap.hasResult) addMsg('bot', busyNoResultText(lang));
      else if (!snap || !snap.hasResult) addMsg('bot', noResultText(lang));
      else addMsg('bot', resultText(snap, lang));
      return;
    }

    // 8) Help / greeting / thanks
    if (
      /\b(?:help|commands?|capabilities|guide|tutorial)\b/.test(norm) ||
      /\bwhat\s+can\s+you\s+do\b|\bhow\s+to\s+use\b/.test(norm) ||
      /\b(?:sahajjo|sahayta|ki\s*paro|kivabe\s*use)\b/.test(norm) ||
      /সাহায্য|সহায়তা|কি\s*পারো|কী\s*পারো|কিভাবে\s*ব্যবহার|কমান্ড|গাইড/.test(raw)
    ) {
      addMsg('bot', helpText(lang));
      return;
    }
    if (
      /^(?:hi|hello|hey|yo|assalamu\s+alaikum|salam|নমস্কার|হ্যালো|হাই|আসসালামু\s*আলাইকুম)(?:\s+(?:fr\s+)?agent)?[\s!,.]*$/.test(norm) ||
      /^(?:hi|hello|hey|yo)(?:\s+(?:fr\s+)?agent)?[\s!,.]*$/.test(norm)
    ) {
      addMsg('bot', greetingReply(lang));
      return;
    }
    if (
      /\b(?:thanks|thank|thx|dhonnobad|dhanyabad)\b/.test(norm) ||
      /ধন্যবাদ|থ্যাংক/.test(raw)
    ) {
      addMsg('bot', thanksReply(lang));
      return;
    }
    if (
      /\b(?:who\s+are\s+you|your\s+name|what\s+are\s+you|tumi\s+ke|apni\s+ke)\b/.test(norm) ||
      /তুমি\s*কে|আপনি\s*কে/.test(raw)
    ) {
      addMsg('bot', lang === 'en'
        ? '🤖 I\'m FR Agent — a small on-device assistant built into FR ISP Test. I can run the on-demand speed test, explain measured results, set your package speed and copy the report. Nothing leaves your device.'
        : '🤖 আমি FR Agent — FR ISP Test-এর ভেতরে থাকা ছোট on-device সহকারী। অন-ডিমান্ড স্পিড টেস্ট চালানো, Measured ফলাফল ব্যাখ্যা করা, প্যাকেজ স্পিড সেট করা ও রিপোর্ট কপি করা আমার কাজ। কোনো ডেটা ডিভাইস ছাড়ে না।');
      return;
    }

    // 9) Fallback — local only, no network request
    addMsg('bot', unknownText(lang));
  }

  async function sendMessage(text) {
    const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_INPUT);
    if (!value) return;
    // Detect language early so the "You" label matches the message.
    if (els && els.chat) {
      const norm = normalizeDigits(value).toLowerCase();
      ui.lastLang = detectLang(value, norm);
    }
    addMsg('user', value);
    try {
      await route(value);
    } catch (err) {
      console.error('[FR Agent] route error', err);
      addMsg('bot', ui.lastLang === 'en'
        ? '⚠️ Something went wrong while handling that command. Please try again.'
        : '⚠️ কমান্ডটি প্রসেস করতে সমস্যা হয়েছে — আবার চেষ্টা করুন।');
    }
  }

  // ---------------------------------------------------------------------------
  // Host events (progress strip + tests started from the main Start button)
  // ---------------------------------------------------------------------------
  function onHostEvent(event) {
    const d = event && event.detail;
    if (!d || !d.type) return;

    if (d.type === 'agent-start') {
      if (ui.pendingRun) {
        setLive(startLiveText(ui.lastLang));
      } else {
        const lang = ui.lastLang || 'bn';
        setLive(startLiveText(lang));
        addMsg('bot', lang === 'en'
          ? '▶ On-demand speed test started — I\'ll post the measured result here when it finishes.'
          : '▶ On-demand speed test শুরু হয়েছে — শেষ হলে এখানেই Measured ফলাফল দেব।');
      }
      syncControls();
      return;
    }

    if (d.type === 'agent-progress') {
      setLive(d.label || (ui.lastLang === 'en' ? 'Running…' : 'চলছে…'));
      return;
    }

    if (d.type === 'agent-done') {
      if (ui.pendingRun) return; // the awaiting run flow appends the result itself
      setLive(null);
      const lang = ui.lastLang || 'bn';
      const snap = safeSnapshot();
      if (snap && snap.hasResult) {
        addMsg('bot', resultText(snap, lang));
      } else if (d.aborted) {
        addMsg('bot', abortedText(lang));
      }
      syncControls();
    }
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  function init() {
    els = {
      card: $('agentCard'),
      chat: $('agentChat'),
      live: $('agentLive'),
      liveText: $('agentLiveText'),
      form: $('agentForm'),
      input: $('agentInput'),
      send: $('agentSend'),
      clear: $('agentClear'),
      suggestions: $('agentSuggestions'),
    };
    if (!els.card || !els.form || !els.chat || !els.input) return;

    // Keep a single static welcome bubble from HTML if present; otherwise add it.
    if (!els.chat.children.length) addMsg('bot', welcomeText(ui.lastLang));

    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = (els.input.value || '').trim();
      if (!text) return;
      els.input.value = '';
      void sendMessage(text);
    });

    if (els.clear) {
      els.clear.addEventListener('click', () => {
        els.chat.innerHTML = '';
        addMsg('bot', welcomeText(ui.lastLang));
        els.input.value = '';
        try { els.input.focus(); } catch (_) {}
        syncControls();
      });
    }

    if (els.suggestions) {
      els.suggestions.addEventListener('click', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('button[data-agent-cmd]') : null;
        if (!target || target.disabled) return;
        const cmd = target.getAttribute('data-agent-cmd');
        if (cmd) void sendMessage(cmd);
      });
    }

    window.addEventListener('fr-isp-agent', onHostEvent);
    syncControls();
    console.log('[FR Agent] Ready — on-device, on-demand only.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
