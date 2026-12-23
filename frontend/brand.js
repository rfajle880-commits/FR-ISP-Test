/*
 * FR ISP Test — lightweight brand logo loader
 * ------------------------------------------------------------
 * Order: persisted data URL → bundled ./assets/fr-isp-test.png →
 *        ./fr-isp-test.png (→ legacy bundled name) → inline SVG fallback.
 * No network request is made for bundled files; no broken image icon is
 * ever shown because each source is probed before it is attached.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'fr_brand_logo_v1';
  const BUNDLED_PATHS = ['./assets/fr-isp-test.png', './fr-isp-test.png', './assets/FRISPTest.png'];
  const MAX_FILE_BYTES = 1.5 * 1024 * 1024;

  function probeImage(src) {
    return new Promise(function (resolve) {
      if (typeof Image === 'undefined' || !src) return resolve(false);
      const probe = new Image();
      let done = false;
      const finish = function (ok) {
        if (done) return;
        done = true;
        probe.onload = probe.onerror = null;
        resolve(ok);
      };
      probe.onload = function () { finish(probe.naturalWidth > 0 && probe.naturalHeight > 0); };
      probe.onerror = function () { finish(false); };
      probe.src = src;
      if (probe.complete && probe.naturalWidth > 0) finish(true);
    });
  }

  function getEls(els) {
    const doc = root.document;
    return {
      img: (els && els.img) || doc.getElementById('brandLogo'),
      fallback: (els && els.fallback) || doc.getElementById('brandLogoFallback'),
      wrap: (els && els.wrap) || doc.getElementById('brandLogoWrap'),
    };
  }

  function readSaved() {
    try {
      const saved = root.localStorage.getItem(STORAGE_KEY);
      return saved && /^data:image\//i.test(saved) ? saved : null;
    } catch (_) { return null; }
  }

  function saveLogo(dataUrl) {
    try {
      root.localStorage.setItem(STORAGE_KEY, dataUrl);
      return true;
    } catch (_) { return false; }
  }

  function clearSavedLogo() {
    try { root.localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  function attach(els, src, source) {
    const e = getEls(els);
    if (e.img) {
      e.img.hidden = false;
      e.img.src = src;
      e.img.alt = 'FR ISP Test logo';
      e.img.dataset.source = source;
    }
    if (e.fallback) e.fallback.hidden = true;
    if (e.wrap) e.wrap.dataset.source = source;
  }

  function showFallback(els) {
    const e = getEls(els);
    if (e.img) {
      e.img.hidden = true;
      e.img.removeAttribute('src');
      e.img.dataset.source = 'fallback';
    }
    if (e.fallback) e.fallback.hidden = false;
    if (e.wrap) e.wrap.dataset.source = 'fallback';
  }

  async function loadBrandLogo(els) {
    const saved = readSaved();
    if (saved) {
      if (await probeImage(saved)) {
        attach(els, saved, 'saved');
        return { source: 'saved', src: saved };
      }
      clearSavedLogo();
    }
    for (let i = 0; i < BUNDLED_PATHS.length; i++) {
      const path = BUNDLED_PATHS[i];
      if (await probeImage(path)) {
        attach(els, path, 'bundled');
        return { source: 'bundled', src: path };
      }
    }
    showFallback(els);
    return { source: 'fallback', src: null };
  }

  // Applies a picked image immediately and persists it as a data URL when allowed.
  async function applyLogoFile(file, els) {
    if (!file) return { ok: false, error: 'কোনো ফাইল নির্বাচন করা হয়নি' };
    if (!/^image\//i.test(file.type || '')) return { ok: false, error: 'শুধু image ফাইল দিন (PNG/JPG/WebP)' };
    if (file.size > MAX_FILE_BYTES) return { ok: false, error: 'লোগো ১.৫ MB-এর ছোট হতে হবে' };
    const dataUrl = await new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('read failed')); };
      reader.readAsDataURL(file);
    }).catch(function () { return ''; });
    if (!/^data:image\//i.test(dataUrl)) return { ok: false, error: 'ছবিটি পড়া যায়নি' };
    if (!(await probeImage(dataUrl))) return { ok: false, error: 'ছবিটি বৈধ নয় বা corrupt' };
    const persisted = saveLogo(dataUrl);
    attach(els, dataUrl, 'picked');
    return { ok: true, persisted: persisted, src: dataUrl };
  }

  function setupLogoPicker(input, els, onMessage) {
    if (!input) return;
    input.addEventListener('change', async function () {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const res = await applyLogoFile(file, els);
        if (typeof onMessage === 'function') {
          if (res.ok) onMessage(res.persisted ? 'লোগো সেভ ও প্রয়োগ হয়েছে' : 'লোগো প্রয়োগ হয়েছে (স্টোরেজ পূর্ণ)', 'ok');
          else onMessage(res.error, 'bad');
        }
      } catch (_) {
        if (typeof onMessage === 'function') onMessage('লোগো লোড করা যায়নি', 'bad');
      } finally {
        input.value = '';
      }
    });
  }

  root.loadBrandLogo = loadBrandLogo;
  root.FRBrand = {
    STORAGE_KEY: STORAGE_KEY,
    BUNDLED_PATHS: BUNDLED_PATHS,
    loadBrandLogo: loadBrandLogo,
    applyLogoFile: applyLogoFile,
    setupLogoPicker: setupLogoPicker,
    clearSavedLogo: clearSavedLogo,
  };
})(typeof window !== 'undefined' ? window : globalThis);
