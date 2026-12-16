// Spot the Difference Studio — UI wiring

import { generatePuzzle, DIFF_DEFAULTS, THEMES } from './engine.js';
import { exportPdf } from './pdf.js';
import { loadLibrary, librarySize, getLibraryPuzzle, sampleLibraryPuzzles, photoSvg, setLibraryAccess, isFullLibrary } from './library.js';

const CONFIG = {
  // shown in PDF footers; uses the real host once deployed, falls back to the target domain locally
  siteUrl: /localhost|127\.0\.0\.1/.test(location.hostname) ? 'spotdifferencestudio.com' : location.host,
  // Pro checkout + license server (Cloudflare Worker, folder sds-pro-worker). ?proapi= override works on localhost only
  proApi: (/localhost|127\.0\.0\.1/.test(location.hostname) && new URLSearchParams(location.search).get('proapi')) || 'https://sds-pro.ielts-room.workers.dev',
  youtubeUrl: 'https://www.youtube.com/@SpotHunt', // Spot Hunt channel URL for cross-promotion
  // Amazon pages for our paperback books. Leave '' until the book is live; its button stays hidden.
  amazonBooks: { b1: '', b2: '' },
};

const state = {
  style: 'toon',               // 'toon' | 'photo' (library styles) | 'classic' (procedural SVG)
  themeId: 'garden',
  difficulty: 'medium',
  diffCount: DIFF_DEFAULTS.medium,
  pageFormat: 'a4',
  layout: 'side',
  bw: false,
  seed: null,
  photoNum: null,
  puzzle: null,
  showAnswers: false,
  pro: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

/* ---------- license ---------- */

const LICENSE_RE = /^[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$/i;

async function proPost(path, data) {
  const res = await fetch(CONFIG.proApi + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// Only keys issued by our license server are accepted.
async function checkLicense(key) {
  key = key.trim().toUpperCase();
  if (!LICENSE_RE.test(key)) return { ok: false, msg: 'That does not look like a license key.' };
  try {
    const r = await proPost('/verify', { key });
    if (r.data.ok) return { ok: true };
    return { ok: false, msg: 'License key not found. Check for typos.' };
  } catch (e) {
    return { ok: false, msg: 'Could not reach the license server. Please try again in a moment.', offline: true };
  }
}

function unlockWithKey(key) {
  localStorage.setItem('sds_license', key);
  applyPro(true);
}

/* ---------- PayPal checkout ---------- */

function loadScript(src) {
  return new Promise((ok, fail) => {
    const el = document.createElement('script');
    el.src = src; el.onload = ok; el.onerror = fail;
    document.head.appendChild(el);
  });
}

async function setupCheckout() {
  const box = $('#paypal-buttons');
  const msg = $('#checkout-msg');
  if (!box) return;
  try {
    const cfg = await (await fetch(CONFIG.proApi + '/config')).json();
    if (!cfg.clientId) throw new Error('not configured');
    await loadScript(`https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(cfg.clientId)}&currency=${cfg.currency || 'USD'}&intent=capture`);
    window.paypal.Buttons({
      style: { layout: 'vertical', shape: 'pill', label: 'pay' },
      createOrder: async () => {
        msg.className = 'license-msg'; msg.textContent = '';
        const r = await proPost('/order', {});
        if (!r.data.id) throw new Error('order');
        return r.data.id;
      },
      onApprove: async (data) => {
        msg.className = 'license-msg'; msg.textContent = 'Confirming your payment…';
        const r = await proPost('/capture', { orderID: data.orderID });
        if (r.data.key) {
          $('#new-key-value').textContent = r.data.key;
          $('#new-key').style.display = '';
          if (r.data.email) {   // the license server emails the key to the PayPal address
            const note = $('#key-mail-note');
            note.textContent = `We're also emailing this key to ${r.data.email}. If it doesn't arrive, check spam, and copy or download the key now to be safe.`;
            note.classList.add('ok'); note.style.display = '';
          }
          msg.classList.add('ok');
          msg.textContent = `Payment received — Pro unlocked! Order ID: ${data.orderID}`;
          unlockWithKey(r.data.key);
        } else {
          msg.classList.add('err');
          msg.textContent = `We could not confirm the payment. If you were charged, use "Lost your key?" with order ID ${data.orderID}.`;
        }
      },
      onError: () => {
        msg.className = 'license-msg err';
        msg.textContent = 'Checkout failed. Please try again.';
      },
    }).render(box);
  } catch (e) {
    msg.className = 'license-msg err';
    msg.textContent = 'Checkout is temporarily unavailable. Please try again later.';
  }
}

function applyPro(on) {
  const was = state.pro;
  state.pro = on;
  setLibraryAccess(on ? localStorage.getItem('sds_license') : null, CONFIG.proApi);
  if (was !== on && state.puzzle && state.style !== 'classic') { state.photoNum = null; regenerate(true); }
  $$('#batch-select option[data-pro]').forEach(o => { o.disabled = !on; });
  $('#pro-status').textContent = on ? 'Pro is active on this device. Thank you!' : '';
  $('#license-box').style.display = on ? 'none' : '';
}

/* ---------- generation ---------- */

function newSeed() { return Math.floor(Math.random() * 900000) + 100000; }

async function regenerate(fresh = true) {
  if (state.style !== 'classic') {
    try {
      await loadLibrary();
      if (!librarySize(state.style)) throw new Error('empty style');
    } catch (e) {
      // library not deployed — fall back to classic so the tool still works
      setStyle('classic');
      return;
    }
    state.puzzle = getLibraryPuzzle(state.style, fresh ? null : state.photoNum);
    state.photoNum = state.puzzle.num;
    $('#seed-input').value = state.photoNum;
  } else {
    if (fresh || !state.seed) state.seed = newSeed();
    state.puzzle = generatePuzzle({
      themeId: state.themeId,
      difficulty: state.difficulty,
      diffCount: state.diffCount,
      seed: state.seed,
      bw: state.bw,
    });
    $('#seed-input').value = state.seed;
  }
  renderPreview();
}

function renderPreview() {
  const p = state.puzzle;
  if (!p) return;
  if (p.photo) {
    $('#pv-a').innerHTML = photoSvg(p.aUrl);
    $('#pv-b').innerHTML = photoSvg(p.bUrl, state.showAnswers ? p.regions : null);
    $('#pv-meta').textContent = isFullLibrary()
      ? `${p.styleLabel} #${p.num} of ${librarySize(p.style)} · ${p.count} differences`
      : `Free sample ${p.num} of ${librarySize(p.style)} · ${p.count} differences · Pro unlocks the full library`;
    $('#print-a').innerHTML = photoSvg(p.aUrl);
    $('#print-b').innerHTML = photoSvg(p.bUrl);
    $('#print-foot').textContent = `${p.styleLabel} #${p.num} · free printables at ${CONFIG.siteUrl}`;
  } else {
    $('#pv-a').innerHTML = p.svgA;
    $('#pv-b').innerHTML = state.showAnswers ? p.svgAnswer : p.svgB;
    $('#pv-meta').textContent = `Puzzle #${p.seed} · ${THEMES[p.themeId].label} · ${p.difficulty} · ${p.count} differences`;
    $('#print-a').innerHTML = p.svgA;
    $('#print-b').innerHTML = p.svgB;
    $('#print-foot').textContent = `Puzzle #${p.seed} · free printables at ${CONFIG.siteUrl}`;
  }
  $('#pv-imgs').classList.toggle('side', state.layout === 'side');
  $('#print-title').textContent = 'Spot the Difference!';
  $('#print-sub').textContent = `Can you find all ${p.count} differences?`;
}

function setStyle(style) {
  state.style = style;
  $$('#style-seg button').forEach(b => b.classList.toggle('active', b.dataset.value === style));
  document.body.classList.toggle('photo-mode', style !== 'classic');
  state.photoNum = null; // numbering is per-style
  regenerate(true);
}

/* ---------- events ---------- */

function bind() {
  $$('#style-seg button').forEach(btn => btn.addEventListener('click', () => setStyle(btn.dataset.value)));

  $$('.theme-btn').forEach(btn => btn.addEventListener('click', () => {
    $$('.theme-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.themeId = btn.dataset.theme;
    regenerate();
  }));

  $$('#difficulty-seg button').forEach(btn => btn.addEventListener('click', () => {
    $$('#difficulty-seg button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.difficulty = btn.dataset.value;
    state.diffCount = DIFF_DEFAULTS[state.difficulty];
    $('#diff-count').value = state.diffCount;
    regenerate();
  }));

  $('#diff-count').addEventListener('change', (e) => {
    state.diffCount = Math.max(3, Math.min(15, parseInt(e.target.value, 10) || 8));
    e.target.value = state.diffCount;
    regenerate(false);
  });

  $('#page-format').addEventListener('change', (e) => { state.pageFormat = e.target.value; });

  $$('#layout-seg button').forEach(btn => btn.addEventListener('click', () => {
    $$('#layout-seg button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.layout = btn.dataset.value;
    renderPreview();
  }));

  $('#seed-input').addEventListener('change', (e) => {
    const v = parseInt(e.target.value, 10);
    if (v > 0) {
      if (state.style !== 'classic') state.photoNum = v; else state.seed = v;
      regenerate(false);
    }
  });
  $('#seed-random').addEventListener('click', () => regenerate(true));

  $('#btn-generate').addEventListener('click', () => regenerate(true));

  $('#bw-toggle').addEventListener('change', (e) => {
    state.bw = e.target.checked;
    regenerate(false);
  });

  $('#answers-toggle').addEventListener('change', (e) => {
    state.showAnswers = e.target.checked;
    renderPreview();
  });

  $('#btn-print').addEventListener('click', () => window.print());

  $('#btn-pdf').addEventListener('click', async () => {
    const btn = $('#btn-pdf');
    btn.disabled = true; btn.textContent = 'Preparing PDF…';
    try {
      await exportPdf([state.puzzle], { pageFormat: state.pageFormat, siteUrl: CONFIG.siteUrl });
    } finally {
      btn.disabled = false; btn.textContent = '⬇ Download PDF';
    }
  });

  $('#btn-batch').addEventListener('click', async () => {
    const n = parseInt($('#batch-select').value, 10);
    if (n > 3 && !state.pro) { location.hash = '#pro'; return; }
    const btn = $('#btn-batch');
    btn.disabled = true;
    try {
      let puzzles;
      if (state.style !== 'classic') {
        await loadLibrary();
        puzzles = sampleLibraryPuzzles(state.style, n);
      } else {
        puzzles = [];
        for (let i = 0; i < n; i++) {
          puzzles.push(generatePuzzle({
            themeId: state.themeId,
            difficulty: state.difficulty,
            diffCount: state.diffCount,
            seed: newSeed(),
            bw: state.bw,
          }));
        }
      }
      await exportPdf(puzzles, {
        pageFormat: state.pageFormat, siteUrl: CONFIG.siteUrl,
        onProgress: (i, total) => { btn.textContent = `Rendering ${i}/${total}…`; },
      });
    } finally {
      btn.disabled = false; btn.textContent = 'Generate pack';
    }
  });

  $('#license-apply').addEventListener('click', async () => {
    const key = $('#license-input').value;
    const msg = $('#license-msg');
    msg.className = 'license-msg';
    msg.textContent = 'Checking…';
    const res = await checkLicense(key);
    if (res.ok) {
      unlockWithKey(key.trim().toUpperCase());
      msg.classList.add('ok'); msg.textContent = 'Pro unlocked. Enjoy!';
    } else {
      msg.classList.add('err'); msg.textContent = res.msg;
    }
  });

  $('#recover-btn')?.addEventListener('click', async () => {
    const msg = $('#recover-msg');
    msg.className = 'license-msg'; msg.textContent = 'Looking up…';
    try {
      const r = await proPost('/recover', { email: $('#recover-email').value, orderID: $('#recover-order').value });
      if (r.data.key) {
        $('#license-input').value = r.data.key;
        msg.classList.add('ok'); msg.textContent = `Found it: ${r.data.key} — click Apply.`;
      } else {
        msg.classList.add('err'); msg.textContent = 'No purchase found for that email and order ID.';
      }
    } catch (e) {
      msg.classList.add('err'); msg.textContent = 'Could not reach the license server. Please try again.';
    }
  });
  setupCheckout();
  $('#key-copy')?.addEventListener('click', async () => {
    const key = $('#new-key-value').textContent;
    try { await navigator.clipboard.writeText(key); $('#key-copy').textContent = 'Copied!'; }
    catch (e) { window.prompt('Copy your license key:', key); }
  });
  $('#key-download')?.addEventListener('click', () => {
    const key = $('#new-key-value').textContent;
    const text = `Spot the Difference Studio Pro license key\n\n${key}\n\nEnter it at https://spothuntstudio.com/spot-difference-studio/#pro\nLost it? Use "Lost your key?" there with your PayPal email and transaction ID.\n`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = 'spot-difference-studio-pro-key.txt';
    document.body.appendChild(a); a.click(); a.remove();
  });
  $$('[data-amazon-book]').forEach(el => {
    const url = CONFIG.amazonBooks[el.dataset.amazonBook];
    if (url) el.querySelector('a').href = url; else el.style.display = 'none';
  });
  if (CONFIG.youtubeUrl) {
    const yt = $('#yt-link');
    if (yt) { yt.href = CONFIG.youtubeUrl; yt.style.display = ''; }
  }
}

/* ---------- init ---------- */

document.addEventListener('DOMContentLoaded', () => {
  bind();
  const saved = localStorage.getItem('sds_license');
  if (saved) {
    applyPro(true);
    // re-check in the background; drop keys our server never issued (network errors keep Pro on)
    checkLicense(saved).then(r => {
      if (!r.ok && !r.offline) { localStorage.removeItem('sds_license'); applyPro(false); }
    });
  }
  setStyle(state.style);
});
