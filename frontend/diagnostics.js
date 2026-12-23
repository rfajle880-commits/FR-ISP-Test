/*
 * FR ISP Test — Logical diagnostics
 * ------------------------------------------------------------
 * Pure, dependency-free functions. Every output separates what was
 * MEASURED (HTTP timings, loss, bytes, optional gateway ping, link events)
 * from what is INFERRED (possible weak Wi-Fi, cabling, ONU or power clue).
 *
 * A browser/WebView cannot measure charger voltage, optical power or read
 * PPPoE/WAN counters. Those are deliberately reported as "not measured".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FRDiagnostics = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SEV = { ok: 0, info: 1, warn: 2, bad: 3 };

  function num(v) {
    const n = Number(v);
    return v !== null && v !== '' && Number.isFinite(n) ? n : null;
  }

  function finiteList(list) {
    return Array.isArray(list) ? list.map(num).filter(function (v) { return v !== null; }) : [];
  }

  function median(list) {
    if (!list.length) return null;
    const a = list.slice().sort(function (x, y) { return x - y; });
    const mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  function maxSev(a, b) {
    return (SEV[b] || 0) > (SEV[a] || 0) ? b : a;
  }

  function fmt(v, digits) {
    const n = num(v);
    if (n === null) return '—';
    return n.toFixed(digits == null ? 1 : digits).replace(/\.0+$/, '');
  }

  function linkCounts(input) {
    const l = (input && input.linkEvents) || {};
    const offline = Math.max(0, Math.round(num(l.offlineCount != null ? l.offlineCount : l.offline) || 0));
    const reconnect = Math.max(0, Math.round(num(l.reconnectCount != null ? l.reconnectCount : l.reconnects) || 0));
    return { offline: offline, reconnect: reconnect, drops: offline + reconnect };
  }

  function makeResult(id, title, severity, label, summary, evidence, flags, extra) {
    return Object.assign({
      id: id,
      title: title,
      severity: severity,
      label: label,
      summary: summary,
      evidence: evidence.filter(Boolean),
      flags: flags || [],
      measured: /Measured/.test(label),
      inferred: /Inferred/.test(label),
    }, extra || {});
  }

  // -------------------------------------------------------------------------
  // 1) Router + charger / power stability clues
  // -------------------------------------------------------------------------
  function checkRouterAndChargerHealth(input) {
    input = input || {};
    const p = input.ping || {};
    const rtts = finiteList(p.samples);
    const links = linkCounts(input);
    const avg = num(p.avgMs);
    const min = num(p.minMs) != null ? num(p.minMs) : (rtts.length ? Math.min.apply(null, rtts) : null);
    const max = num(p.maxMs) != null ? num(p.maxMs) : (rtts.length ? Math.max.apply(null, rtts) : null);
    const net = input.netInfo || {};
    const evidence = [];
    const flags = [];
    let severity = 'ok';

    if (avg !== null || rtts.length) {
      evidence.push('Ping RTT min ' + fmt(min) + ' / avg ' + fmt(avg) + ' / max ' + fmt(max) + ' ms' +
        (rtts.length ? ' (' + rtts.length + ' samples, warm-up excluded)' : '') + ' — Measured');
    }
    if (links.drops > 0) {
      evidence.push('Link events during test: offline ' + links.offline + '×, reconnect ' + links.reconnect + '× — Measured event log');
    }
    if (net.effectiveType || net.rtt != null) {
      evidence.push('Browser network hint: ' + [net.effectiveType, net.rtt != null ? net.rtt + ' ms RTT' : '', net.saveData ? 'data-saver' : '']
        .filter(Boolean).join(', ') + ' — browser hint, Inferred');
    }

    let spikeCount = 0;
    let spikeThreshold = null;
    if (rtts.length >= 3) {
      const med = median(rtts);
      const lo = Math.min.apply(null, rtts);
      spikeThreshold = Math.max(25, med * 2.2, lo * 3 + 15);
      spikeCount = rtts.filter(function (v) { return v > spikeThreshold; }).length;
    } else if (max !== null && min !== null && max - min > 80 && max > 80) {
      spikeCount = 1;
      spikeThreshold = min + 60;
    }

    if (links.drops > 0) flags.push('link_drop');
    if (spikeCount > 0) flags.push('rtt_spikes');

    let summary;
    if (avg === null && !rtts.length) {
      severity = 'info';
      if (links.drops > 0) {
        severity = links.drops >= 2 ? 'bad' : 'warn';
        summary = 'Ping সম্পন্ন হয়নি এবং টেস্টের মধ্যে লিংক ড্রপ/রিকানেক্ট হয়েছে — দুর্বল Wi-Fi অথবা রাউটার/চার্জার পাওয়ার স্থিতিশীলতা যাচাই করুন।';
      } else {
        summary = 'Ping sample পাওয়া যায়নি — রাউটার/চার্জার স্থিতিশীলতা যাচাই করা যায়নি।';
      }
    } else if (links.drops > 0 && spikeCount > 0) {
      severity = links.drops >= 2 ? 'bad' : 'warn';
      summary = 'লিংক ড্রপ/রিকানেক্টের সাথে RTT স্পাইক মিলেছে — দুর্বল Wi-Fi সিগন্যাল অথবা রাউটার/চার্জার পাওয়ার ওঠানামা (dip) হতে পারে।';
    } else if (links.drops > 0) {
      severity = links.drops >= 2 ? 'bad' : 'warn';
      summary = 'টেস্টের মধ্যে লিংক ড্রপ/রিকানেক্ট ধরা পড়েছে — Wi-Fi দূরত্ব/সিগন্যাল এবং রাউটার/চার্জার পাওয়ার স্থিতিশীলতা যাচাই করুন।';
    } else if (spikeCount > 0) {
      const heavy = spikeCount >= 2 || (max !== null && spikeThreshold !== null && max > spikeThreshold * 1.5);
      severity = heavy ? 'warn' : 'info';
      summary = 'RTT স্পাইক দেখা গেছে (' + spikeCount + '/' + Math.max(rtts.length, 1) + ' sample) — দুর্বল Wi-Fi/interference বা রাউটার লোড সম্ভব; চার্জারের ভোল্টেজ সরাসরি মাপা যায় না।';
    } else {
      summary = 'কোনো লিংক ড্রপ বা অস্বাভাবিক RTT স্পাইক দেখা যায়নি। চার্জার/রাউটারের ভৌত ভোল্টেজ এই অ্যাপ মাপে না।';
    }

    if (spikeCount > 0 && spikeThreshold !== null) {
      evidence.push('RTT spike: ' + spikeCount + ' sample > ' + fmt(spikeThreshold) + ' ms threshold — Measured timings, threshold Inferred');
    }

    return makeResult(
      'router', 'Router & Charger Health', severity,
      links.drops > 0 || spikeCount > 0 ? 'Measured events + Inferred cause' : 'Measured + limitation',
      summary, evidence, flags,
      { spikes: spikeCount, linkDrops: links.drops }
    );
  }

  // -------------------------------------------------------------------------
  // 2) Local cable / RJ45 / interference + ping loss
  // -------------------------------------------------------------------------
  function checkLocalCableAndPingLoss(input) {
    input = input || {};
    const p = input.ping || {};
    const local = input.localHop && input.localHop.ok !== false ? input.localHop : null;
    const localHasNumbers = !!(local && (
      num(local.lossPercent) !== null || num(local.jitterMs) !== null || num(local.avgMs) !== null
    ));
    const upLoss = num(p.lossPercent);
    const upJitter = num(p.jitterMs);
    const upAvg = num(p.avgMs);
    const evidence = [];
    const flags = [];
    let severity = 'ok';
    let summary;

    if (upLoss !== null || upJitter !== null || upAvg !== null) {
      evidence.push('Upstream/APAC ping: avg ' + fmt(upAvg) + ' ms, jitter ' + fmt(upJitter) + ' ms, loss ' + fmt(upLoss) + '% — Measured');
    }

    if (localHasNumbers) {
      const lLoss = local.gatewayReachable === false ? 100 : num(local.lossPercent);
      const lJitter = num(local.jitterMs);
      const lAvg = num(local.avgMs);
      evidence.push('Gateway hop' + (local.gatewayIp ? ' (' + local.gatewayIp + ')' : '') + ': avg ' + fmt(lAvg) + ' ms, jitter ' +
        fmt(lJitter) + ' ms, loss ' + fmt(lLoss) + '% — Measured local ping');

      let localBad = false;
      let localWarn = false;
      if (lLoss !== null && lLoss >= 1) {
        flags.push('local_link_loss');
        localBad = localBad || lLoss >= 5;
        localWarn = true;
        evidence.push('Gateway hop loss ' + fmt(lLoss) + '% — local link/interference clue (Inferred)');
      }
      if (lJitter !== null && lJitter >= 8) {
        flags.push('local_link_jitter');
        localBad = localBad || lJitter >= 20;
        localWarn = true;
        evidence.push('Gateway hop jitter ' + fmt(lJitter) + ' ms — unstable local link clue (Inferred)');
      }
      if (lAvg !== null && lAvg >= 15 && lJitter !== null && lJitter >= 5) {
        if (flags.indexOf('local_link_jitter') < 0) flags.push('local_link_jitter');
        localWarn = true;
      }

      const upstreamIssue = (upLoss !== null && upLoss >= 1) || (upJitter !== null && upJitter >= 25);

      if (localWarn) {
        severity = localBad ? 'bad' : 'warn';
        summary = 'Gateway hop-এ loss/jitter বেড়েছে — সম্ভাব্য ঢিলা RJ45/LAN কেবল, দুর্বল কrimpিং বা লোকাল interference; Wi-Fi হলে সিগন্যাল/চ্যানেল চেক করুন।';
      } else if (upstreamIssue) {
        severity = (upLoss !== null && upLoss >= 2) || (upJitter !== null && upJitter >= 40) ? 'warn' : 'info';
        summary = 'লোকাল/gateway hop পরিষ্কার (loss ' + fmt(lLoss) + '%, jitter ' + fmt(lJitter) + ' ms); loss/jitter মূলত upstream/ISP-এ বেশি — RJ45 কেবলের চেয়ে ONU/ISP রুট সম্ভবত বেশি জড়িত।';
      } else {
        summary = 'লোকাল/gateway hop ও upstream loss/jitter স্বাভাবিক — এই sample-এ ঢিলা RJ45/কেবল সমস্যার স্পষ্ট সংকেত নেই।';
      }
    } else if ((upLoss !== null && upLoss >= 1) || (upJitter !== null && upJitter >= 25)) {
      flags.push('upstream_loss_unlocalized');
      severity = (upLoss !== null && upLoss >= 5) || (upJitter !== null && upJitter >= 60) ? 'bad' : 'warn';
      summary = 'Upstream loss ' + fmt(upLoss) + '% / jitter ' + fmt(upJitter) + ' ms আছে, কিন্তু gateway hop আলাদাভাবে মাপা যায়নি — লোকাল RJ45/কেবল নাকি ONU/ISP, নিশ্চিতভাবে আলাদা করা যাচ্ছে না।';
      evidence.push('Gateway hop not measured — local cabling cannot be isolated (limitation)');
    } else if (upJitter !== null && upJitter >= 12) {
      severity = 'info';
      summary = 'Upstream jitter মাঝারি (' + fmt(upJitter) + ' ms); gateway hop মাপা যায়নি, তাই লোকাল RJ45/কেবল নিশ্চিতভাবে যাচাই করা হয়নি।';
      evidence.push('Gateway hop not measured — local cabling cannot be isolated (limitation)');
    } else {
      severity = 'info';
      summary = 'Upstream ping/loss স্বাভাবিক; তবে gateway hop মাপা যায়নি — লোকাল RJ45/কেবল আলাদাভাবে যাচাই করা হয়নি।';
      evidence.push('Gateway hop not measured — local cabling cannot be isolated (limitation)');
    }

    return makeResult(
      'cable', 'Local Cable & Ping Loss', severity,
      localHasNumbers ? 'Measured (local + upstream) + Inferred cause' : 'Measured upstream; local hop not measured',
      summary, evidence, flags,
      { localMeasured: localHasNumbers }
    );
  }

  // -------------------------------------------------------------------------
  // 3) ONU congestion / adapter brownout clues
  // -------------------------------------------------------------------------
  function checkOnuAndChargerClues(input) {
    input = input || {};
    const p = input.ping || {};
    const local = input.localHop && input.localHop.ok !== false ? input.localHop : null;
    const localAvailable = !!(local && (
      num(local.lossPercent) !== null || num(local.avgMs) !== null || local.gatewayReachable === false
    ));
    const lLoss = local && localAvailable ? (local.gatewayReachable === false ? 100 : num(local.lossPercent)) : null;
    const lAvg = local && localAvailable ? num(local.avgMs) : null;
    const upLoss = num(p.lossPercent);
    const upAvg = num(p.avgMs);
    const upJitter = num(p.jitterMs);
    const phases = input.phases || {};
    const errors = Array.isArray(input.errors) ? input.errors : [];
    const dl = input.download || null;
    const ul = input.upload || null;
    const links = linkCounts(input);
    const evidence = [];
    const flags = [];
    const parts = [];
    let severity = 'ok';

    if (localAvailable) {
      evidence.push('Local/gateway hop: avg ' + fmt(lAvg) + ' ms, loss ' + fmt(lLoss) + '% — Measured');
    } else {
      evidence.push('Local/gateway hop not measured — ONU vs Wi-Fi/WAN cannot be cleanly separated');
    }
    if (upAvg !== null || upLoss !== null) {
      evidence.push('Upstream/APAC: avg ' + fmt(upAvg) + ' ms, jitter ' + fmt(upJitter) + ' ms, loss ' + fmt(upLoss) + '% — Measured');
    }

    const resetCodes = {
      TIMEOUT: 1, CORS_OR_NETWORK: 1, NETWORK: 1, DOWNLOAD_FAILED: 1, UPLOAD_FAILED: 1,
      PING_FAILED: 1, HTTP_500: 1, HTTP_502: 1, HTTP_503: 1, HTTP_504: 1,
    };
    const resetErrors = errors.filter(function (e) {
      return e && e.code !== 'ABORTED' && e.code !== 'UPLOAD_UNSUPPORTED' && (resetCodes[e.code] || /^HTTP_5/.test(String(e.code || '')));
    });
    const phaseFailures = ['ping', 'download', 'upload'].filter(function (k) {
      return phases[k] && phases[k].ok === false && !phases[k].unsupported && !phases[k].skipped;
    });
    const partialErrors = (dl && Number(dl.errorsCount) > 0) || (ul && Number(ul.errorsCount) > 0);
    const hasResets = resetErrors.length > 0 || phaseFailures.length > 0 || partialErrors;

    if (localAvailable && local.gatewayReachable === false) {
      flags.push('local_unreachable');
      severity = maxSev(severity, 'bad');
      parts.push('গেটওয়ে/ONU লোকাল hop থেকে সাড়া দেয়নি — রাউটার/ONU বন্ধ, পাওয়ার অ্যাডাপ্টার dip বা LAN/Wi-Fi বিচ্ছিন্নতা হতে পারে।');
    } else if (localAvailable && lLoss !== null && lLoss < 1 && upLoss !== null && upLoss >= 1.5) {
      flags.push('upstream_only_loss');
      severity = maxSev(severity, upLoss >= 5 ? 'bad' : 'warn');
      parts.push('লোকাল hop পরিষ্কার (loss ' + fmt(lLoss) + '%) কিন্তু upstream-এ loss ' + fmt(upLoss) + '% — ONU saturation/congestion, optical/line অবনতি বা ISP সেশন সমস্যা সম্ভব।');
    } else if (!localAvailable && ((upLoss !== null && upLoss >= 2) || phaseFailures.indexOf('ping') >= 0)) {
      flags.push('upstream_instability_unlocalized');
      severity = maxSev(severity, (upLoss !== null && upLoss >= 5) ? 'bad' : 'warn');
      parts.push('Upstream loss/timeout দেখা গেছে, কিন্তু gateway hop মাপা যায়নি — ONU congestion নাকি Wi-Fi/লোকাল লিংক, আলাদা করা যাচ্ছে না।');
    }

    if (hasResets) {
      flags.push('abrupt_resets');
      severity = maxSev(severity, 'warn');
      const codes = resetErrors.map(function (e) { return e.code; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 3);
      evidence.push('Reset/timeout/partial failure seen in: ' + (codes.length ? codes.join(', ') : 'speed phases') +
        (partialErrors ? ' (partial stream errors)' : '') + ' — Measured request outcomes');
      parts.push('টেস্টের মাঝে timeout/reset/partial failure দেখা গেছে — ONU congestion অথবা adapter/charger brownout-এর মতো সংকেত মেলে; একটি টেস্টে এদের আলাদা করা যায় না, ONU LOS/PON লাইট ও পাওয়ার অ্যাডাপ্টার চেক করুন।');
    }
    if (links.drops > 0) {
      evidence.push('Link drop/reconnect during test: ' + links.drops + '× — Measured event log');
      if (!hasResets) parts.push('লিংক ড্রপ সংকেতও রয়েছে — পাওয়ার/ওয়াই-ফাই স্থিতিশীলতা চেক করুন।');
    }

    // Only add a cautionary line when an upstream clue exists without local baseline.
    if (!localAvailable && parts.length === 0 && upJitter !== null && upJitter >= 25) {
      flags.push('upstream_instability_unlocalized');
      severity = maxSev(severity, 'warn');
      parts.push('Upstream jitter বেশি (' + fmt(upJitter) + ' ms) — ONU/ISP congestion বা লোকাল ওয়াই-ফাই interference হতে পারে; gateway hop baseline ছাড়া নিশ্চিত নয়।');
    }

    let summary;
    if (parts.length) {
      summary = parts.join(' ');
    } else if (localAvailable) {
      summary = 'লোকাল hop ও upstream-এ স্পষ্ট loss/reset সংকেত নেই; ONU optical power ও PPPoE সেশন এই অ্যাপ সরাসরি মাপে না।';
    } else {
      severity = 'ok';
      summary = 'Upstream-এ স্পষ্ট loss/reset সংকেত নেই; তবে gateway/ONU hop মাপা যায়নি এবং ONU optical/PPPoE সরাসরি পড়া যায় না।';
    }
    evidence.push('Optical power, charger voltage and PPPoE session state are not measurable from browser/WebView — Not measured');

    return makeResult(
      'onu', 'ONU & Power Clues', severity,
      localAvailable ? 'Measured local + upstream + Inferred clue' : 'Measured upstream + Inferred clue',
      summary, evidence, flags,
      { localAvailable: localAvailable, hasResets: hasResets }
    );
  }

  // -------------------------------------------------------------------------
  // 4) Bandwidth, bufferbloat and routing
  // -------------------------------------------------------------------------
  function checkBandwidthAndRouting(input) {
    input = input || {};
    const p = input.ping || {};
    const dl = input.download || null;
    const ul = input.upload || null;
    const dlMbps = num(dl && dl.mbps);
    const ulMbps = num(ul && ul.mbps);
    const pkg = num(input.packageMbps);
    const idle = num(p.avgMs);
    const loadedDl = num(dl && dl.loadedPingMs);
    const loadedUl = num(ul && ul.loadedPingMs);
    const loadedCandidates = [loadedDl, loadedUl].filter(function (v) { return v !== null; });
    const loaded = loadedCandidates.length ? Math.max.apply(null, loadedCandidates) : null;
    const delta = idle !== null && loaded !== null ? Math.max(0, loaded - idle) : null;
    const localBaseline = num(input.localBaselineMbps);
    const server = input.server || null;
    const evidence = [];
    const flags = [];
    const parts = [];
    let severity = 'ok';

    let grade = null;
    if (delta !== null) {
      if (delta <= 15) grade = 'A';
      else if (delta <= 30) grade = 'B';
      else if (delta <= 60) grade = 'C';
      else if (delta <= 120) grade = 'D';
      else grade = 'F';
      evidence.push('Bufferbloat: idle ' + fmt(idle) + ' ms → loaded ' + fmt(loaded) + ' ms (Δ +' + fmt(delta) + ' ms, grade ' + grade + ') — Measured probes under load');
      if (delta > 30) {
        flags.push('bufferbloat');
        severity = maxSev(severity, delta > 90 ? 'bad' : 'warn');
        parts.push('লোডের সময় ping ' + fmt(idle) + ' → ' + fmt(loaded) + ' ms বেড়েছে (Δ +' + fmt(delta) + ' ms, grade ' + grade + ') — load-induced bufferbloat হতে পারে।');
      }
    } else if (dlMbps !== null) {
      evidence.push('Loaded latency probe complete হয়নি — bufferbloat grade unavailable');
    }

    let ratio = null;
    let ratioPct = null;
    if (pkg !== null && pkg > 0 && dlMbps !== null) {
      ratio = dlMbps / pkg;
      ratioPct = Math.round(ratio * 100);
      evidence.push('Download ' + fmt(dlMbps, 2) + ' Mbps = ' + ratioPct + '% of package ' + fmt(pkg, 2) + ' Mbps — Measured ratio');
      if (ratio < 0.8) {
        flags.push('throughput_below_package');
        severity = maxSev(severity, ratio < 0.6 ? 'bad' : 'warn');
        parts.push('প্যাকেজের মাত্র ' + ratioPct + '% স্পিড পাওয়া গেছে — throttling, congestion, Wi-Fi দূরত্ব বা লোকাল লিংক সীমা সম্ভব।');
      }
    }

    if (ratio !== null && ratio < 0.85 && delta !== null && delta > 30) {
      flags.push('possible_congestion');
      severity = maxSev(severity, 'warn');
      const hour = num(input.localHour);
      const peak = hour !== null && hour >= 19 && hour <= 23;
      parts.push(peak
        ? 'স্থানীয় সময় ~' + Math.round(hour) + ':00 (peak window) — peak-hour congestion সম্ভাব্য; অন্য সময়ে আবার তুলনা করুন।'
        : 'কম throughput-এর সাথে বাড়তি latency — congestion সম্ভাব্য; peak-hour নিশ্চিত করতে অন্য সময়ে আবার টেস্ট করুন।');
      evidence.push('Possible congestion clue: low throughput ratio + loaded latency rise' + (peak ? ' during evening window' : '') + ' — Inferred');
    }

    if (localBaseline !== null && localBaseline > 0 && dlMbps !== null) {
      const intlRatio = dlMbps / localBaseline;
      const intlPct = Math.round(intlRatio * 100);
      evidence.push('Local/BDIX baseline ' + fmt(localBaseline, 2) + ' Mbps vs international ' + fmt(dlMbps, 2) + ' Mbps (' + intlPct + '%) — Measured separately');
      if (intlRatio < 0.65) {
        flags.push('bdix_intl_mismatch');
        severity = maxSev(severity, intlRatio < 0.4 ? 'bad' : 'warn');
        parts.push('Local/BDIX baseline ' + fmt(localBaseline, 2) + ' Mbps বনাম international ' + fmt(dlMbps, 2) + ' Mbps (' + intlPct + '%) — local/BDIX বনাম Singapore/international routing পার্থক্য সম্ভব, লোকাল কেবল সমস্যা নয়।');
      }
    } else if (dlMbps !== null) {
      evidence.push('Local/BDIX baseline measured হয়নি — local vs Singapore international তুলনা unavailable (optional Local URL সেটিংস)');
    }

    if (server && server.colo && server.preferredColoHit === false) {
      const place = [server.city, server.country].filter(Boolean).join(', ');
      const isApac = server.isApac !== false;
      if (!isApac) {
        flags.push('non_apac_edge');
        severity = maxSev(severity, 'warn');
        parts.push('Actual edge ' + server.colo + (place ? ' (' + place + ')' : '') + ' — APAC-এর বাইরে; international route detour সম্ভব।');
      } else {
        flags.push('non_preferred_edge');
        parts.push('Actual edge ' + server.colo + (place ? ' (' + place + ')' : '') + ' — SIN/Singapore নয়, APAC edge-auto route; ফলাফল আন্তর্জাতিক রুটেরই।');
      }
      evidence.push('Edge PoP ' + server.colo + (place ? ' (' + place + ')' : '') + ' — Measured server location');
    }

    let summary;
    if (!parts.length) {
      if (dlMbps === null) {
        severity = 'info';
        summary = 'Download বা loaded-latency ডেটা নেই — bufferbloat/routing যাচাই করা যায়নি।';
      } else {
        summary = 'Bufferbloat স্বাভাবিক' + (delta !== null ? ' (Δ +' + fmt(delta) + ' ms, grade ' + grade + ')' : '') +
          '; প্যাকেজ ও রাউটিংয়ে বড় অসঙ্গতির সংকেত নেই।';
      }
    } else {
      summary = parts.join(' ');
    }

    if (localBaseline !== null || ulMbps !== null) {
      if (ulMbps !== null) evidence.push('Upload ' + fmt(ulMbps, 2) + ' Mbps — Measured');
    }

    return makeResult(
      'bandwidth', 'Bandwidth & Routing', severity,
      'Measured throughput/latency + Inferred cause',
      summary, evidence, flags,
      {
        bufferbloat: { idleMs: idle, loadedMs: loaded, deltaMs: delta, grade: grade },
        packageRatio: ratio,
        packagePct: ratioPct,
        localBaselineMbps: localBaseline,
        intlMbps: dlMbps,
      }
    );
  }

  // -------------------------------------------------------------------------
  // Package / loss bar (real measured throughput + request loss vs package)
  // -------------------------------------------------------------------------
  function evaluatePackageAndLoss(input) {
    input = input || {};
    const dlMbps = num(input.download && input.download.mbps);
    const loss = num(input.ping && input.ping.lossPercent);
    const pkg = num(input.packageMbps);
    const hasPackage = !!(pkg !== null && pkg > 0);
    const hasLoss = loss !== null;
    const hasDl = dlMbps !== null;

    if (!hasDl && !hasLoss) {
      return {
        severity: 'info', headline: 'টেস্টের পরে প্যাকেজ ও loss তুলনা এখানে দেখা যাবে',
        detail: 'Package Mbps দিলে measured download ওই প্যাকেজের সাথে তুলনা করা হবে।',
        ratio: null, ratioPct: null, fillPct: 0, lossPct: null, lossFillPct: 0, hasPackage: hasPackage,
      };
    }

    const fillPct = hasPackage && hasDl ? Math.max(0, Math.min(100, (dlMbps / pkg) * 100)) : 0;
    const lossFillPct = hasLoss ? Math.max(0, Math.min(100, loss * 20)) : 0;
    const ratio = hasPackage && hasDl ? dlMbps / pkg : null;
    const ratioPct = ratio !== null ? Math.round(ratio * 100) : null;
    let severity = 'info';
    let headline;
    let detail;

    if (!hasPackage) {
      if (hasLoss && loss >= 2) {
        severity = 'bad';
        headline = 'Packet loss ' + fmt(loss) + '% — possible retransmission/line issue';
        detail = 'Loss বেশি; প্যাকেজ Mbps দিলে throughput-এর সাথে মিলিয়ে দেখা যাবে।';
      } else if (hasLoss && loss >= 1) {
        severity = 'warn';
        headline = 'সামান্য packet loss (' + fmt(loss) + '%) — নজরে রাখুন';
        detail = 'একটি ছোট sample; আবার টেস্ট করে loss ধরে থাকে কিনা দেখুন।';
      } else {
        severity = 'ok';
        headline = 'Loss নেই' + (hasDl ? ' • Download ' + fmt(dlMbps, 2) + ' Mbps' : '');
        detail = 'ঐচ্ছিক Package Mbps লিখলে throughput প্যাকেজের সাথে তুলনা করা হবে।';
      }
      return { severity, headline, detail, ratio, ratioPct, fillPct, lossPct: loss, lossFillPct, hasPackage };
    }

    if (!hasDl) {
      severity = hasLoss && loss >= 2 ? 'bad' : (hasLoss && loss >= 1 ? 'warn' : 'info');
      headline = hasLoss && loss >= 2 ? 'Loss ' + fmt(loss) + '% — download মাপা যায়নি' : 'Download measurement নেই';
      detail = 'প্যাকেজ ' + fmt(pkg, 2) + ' Mbps; throughput ছাড়া প্যাকেজ তুলনা অসম্পূর্ণ।';
      return { severity, headline, detail, ratio, ratioPct, fillPct, lossPct: loss, lossFillPct, hasPackage };
    }

    const dlText = fmt(dlMbps, 2) + ' / ' + fmt(pkg, 2) + ' Mbps';
    if (hasLoss && loss >= 2) {
      severity = 'bad';
      headline = 'Loss ' + fmt(loss) + '% — রিট্রান্সমিশন/লাইন সমস্যা সম্ভব';
      detail = dlText + ' (' + ratioPct + '%) • loss কমলে আবার টেস্ট করুন।';
    } else if (ratio >= 0.85) {
      severity = 'ok';
      headline = 'প্যাকেজের ' + ratioPct + '% পাওয়া গেছে — ঠিক আছে';
      detail = dlText + ' • loss ' + fmt(loss) + '%';
    } else if (ratio >= 0.65) {
      severity = 'warn';
      headline = 'প্যাকেজের ' + ratioPct + '% — throttling/congestion/Wi-Fi limit সম্ভব';
      detail = dlText + ' • loss ' + fmt(loss) + '% • কারণ Inferred, নিশ্চিত নয়।';
    } else {
      severity = 'bad';
      headline = 'প্যাকেজের ' + ratioPct + '% — বড় ঘাটতি';
      detail = dlText + ' • throttling, congestion বা লোকাল লিংক সীমা সম্ভব (Inferred)।';
    }
    return { severity, headline, detail, ratio, ratioPct, fillPct, lossPct: loss, lossFillPct, hasPackage };
  }

  // -------------------------------------------------------------------------
  // One-line Bengali verdict for the bottom report
  // -------------------------------------------------------------------------
  const ISSUE_LABELS = {
    link_drop: 'লিংক ড্রপ/রিকানেক্ট',
    rtt_spikes: 'RTT স্পাইক',
    local_link_loss: 'লোকাল লিংক loss',
    local_link_jitter: 'লোকাল লিংক jitter',
    upstream_loss_unlocalized: 'packet loss/jitter',
    upstream_instability_unlocalized: 'upstream loss/jitter',
    upstream_only_loss: 'upstream packet loss',
    abrupt_resets: 'সংযোগ reset/timeout',
    local_unreachable: 'গেটওয়ে/ONU unreachable',
    bdix_intl_mismatch: 'local বনাম international routing পার্থক্য',
    bufferbloat: 'bufferbloat',
    throughput_below_package: 'প্যাকেজের তুলনায় স্পিড কম',
    possible_congestion: 'congestion সম্ভাবনা',
  };

  function buildVerdict(result, diagnostics, packageCheck) {
    if (!result) return { ok: false, state: 'idle', text: 'টেস্টের জন্য Start চাপুন' };
    const hasSome = !!(result.ping || result.download || result.upload);
    if (result.aborted) return { ok: false, state: 'bad', text: 'সমস্যা: টেস্ট সম্পূর্ণ হয়নি (বাতিল)' };
    if (!hasSome) {
      const err = (result.errors || [])[0];
      if (err && err.code === 'OFFLINE') return { ok: false, state: 'bad', text: 'সমস্যা: ইন্টারনেট সংযোগ নেই' };
      return { ok: false, state: 'bad', text: 'সমস্যা: নেটওয়ার্ক টেস্ট ব্যর্থ' };
    }

    const issues = [];
    const add = function (label) { if (label && issues.indexOf(label) < 0) issues.push(label); };
    (diagnostics || []).forEach(function (d) {
      if (!d || (d.severity !== 'warn' && d.severity !== 'bad')) return;
      (d.flags || []).forEach(function (flag) { if (ISSUE_LABELS[flag]) add(ISSUE_LABELS[flag]); });
    });
    if (packageCheck && packageCheck.ratio !== null && packageCheck.ratio < 0.65) add('প্যাকেজের তুলনায় স্পিড কম');
    if (!result.ok && !issues.length) add('টেস্ট সম্পূর্ণ হয়নি');

    if (!issues.length) return { ok: true, state: 'ok', text: 'কোনো সমস্যা নেই' };
    return { ok: false, state: 'bad', text: 'সমস্যা: ' + issues.slice(0, 2).join('; ') };
  }

  function runAll(input) {
    return [
      checkRouterAndChargerHealth(input),
      checkLocalCableAndPingLoss(input),
      checkOnuAndChargerClues(input),
      checkBandwidthAndRouting(input),
    ];
  }

  return {
    checkRouterAndChargerHealth: checkRouterAndChargerHealth,
    checkLocalCableAndPingLoss: checkLocalCableAndPingLoss,
    checkOnuAndChargerClues: checkOnuAndChargerClues,
    checkBandwidthAndRouting: checkBandwidthAndRouting,
    evaluatePackageAndLoss: evaluatePackageAndLoss,
    buildVerdict: buildVerdict,
    runAll: runAll,
  };
});
