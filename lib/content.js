/**
 * CleanSend — Content Script v2
 *
 * Fixes:
 * 1. Shadow DOM traversal — Discord/Slack put inputs inside shadow roots
 * 2. run_at: document_start — inject BEFORE the page JS runs so we patch
 *    FormData/fetch before Discord's bundled code even loads
 * 3. Drag-and-drop interception — Discord primarily uses drag-drop, not input[file]
 * 4. Clipboard paste interception — Discord supports Ctrl+V image paste
 * 5. Better MutationObserver — watches shadowRoots too
 */

'use strict';

// ═══════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════
let isEnabled = true;

chrome.storage.local.get(['enabled'], (data) => {
  isEnabled = data.enabled !== false;
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SET_ENABLED') isEnabled = msg.enabled;
});

// Registry: key → clean File
const cleanRegistry = new Map();
const recentFileKeys = new Map();

// ═══════════════════════════════════════════════════════════════
// SCRUBBERS (binary — no canvas, no re-encoding)
// ═══════════════════════════════════════════════════════════════
function stripJpeg(buf) {
  const v = new DataView(buf);
  if (v.getUint16(0) !== 0xFFD8) throw new Error('Not JPEG');
  const keep = [new Uint8Array([0xFF, 0xD8])];
  let o = 2;
  while (o + 4 <= v.byteLength) {
    const mk = v.getUint16(o);
    if (mk === 0xFFDA) { keep.push(new Uint8Array(buf, o)); break; }
    if (mk === 0xFFD9) { keep.push(new Uint8Array([0xFF, 0xD9])); break; }
    if ((mk & 0xFF00) !== 0xFF00) break;
    const len = v.getUint16(o + 2);
    const isMeta = mk === 0xFFFE || (mk >= 0xFFE1 && mk <= 0xFFEF);
    if (!isMeta || mk === 0xFFE0) keep.push(new Uint8Array(buf, o, 2 + len));
    o += 2 + len;
  }
  const out = new Uint8Array(keep.reduce((s, c) => s + c.byteLength, 0));
  let p = 0; for (const c of keep) { out.set(c, p); p += c.byteLength; }
  return out.buffer;
}

function stripPng(buf) {
  const v = new DataView(buf);
  const SIG = [137,80,78,71,13,10,26,10];
  for (let i = 0; i < 8; i++) if (v.getUint8(i) !== SIG[i]) throw new Error('Not PNG');
  const STRIP = new Set(['tEXt','iTXt','zTXt','tIME','eXIf','iCCP']);
  const keep = [new Uint8Array(buf, 0, 8)];
  let o = 8;
  while (o + 12 <= v.byteLength) {
    const len = v.getUint32(o);
    const type = String.fromCharCode(...new Uint8Array(buf, o + 4, 4));
    const tot = 12 + len;
    if (!STRIP.has(type)) keep.push(new Uint8Array(buf, o, tot));
    if (type === 'IEND') break;
    o += tot;
  }
  const out = new Uint8Array(keep.reduce((s, c) => s + c.byteLength, 0));
  let p = 0; for (const c of keep) { out.set(c, p); p += c.byteLength; }
  return out.buffer;
}

function stripPdf(buf) {
  const bytes = new Uint8Array(buf.slice(0));
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  for (const key of ['Author','Creator','Producer','Title','Subject','Keywords','CreationDate','ModDate']) {
    const re = new RegExp('\\/' + key + '\\s*\\(([^)]*)\\)', 'g');
    let m;
    while ((m = re.exec(text)) !== null && m[1].length > 0) {
      const s = m.index + m[0].indexOf('(') + 1;
      for (let i = s; i < s + m[1].length; i++) bytes[i] = 0x20;
    }
  }
  return bytes.buffer;
}

function isSupportedFile(file) {
  if (!file) return false;
  const t = (file.type || '').toLowerCase();
  const n = (file.name || '').toLowerCase();
  return t.includes('jpeg') || t.includes('jpg') || t.includes('png') ||
         t.includes('pdf') || n.endsWith('.jpg') || n.endsWith('.jpeg') ||
         n.endsWith('.png') || n.endsWith('.pdf');
}

async function scrubFile(file) {
  const t = file.type.toLowerCase();
  const n = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  let cleanBuf, outType = file.type;
  if (t.includes('jpeg') || t.includes('jpg') || n.endsWith('.jpg') || n.endsWith('.jpeg')) {
    cleanBuf = stripJpeg(buf); outType = 'image/jpeg';
  } else if (t.includes('png') || n.endsWith('.png')) {
    cleanBuf = stripPng(buf); outType = 'image/png';
  } else if (t.includes('pdf') || n.endsWith('.pdf')) {
    cleanBuf = stripPdf(buf); outType = 'application/pdf';
  } else {
    return null;
  }
  return new File([cleanBuf], file.name, { type: outType, lastModified: 0 });
}

function regKey(file) {
  return `${file.name}::${file.size}::${file.lastModified || 0}::${file.type || ''}`;
}

function shouldSkipDuplicateFile(file) {
  const key = regKey(file);
  const now = Date.now();
  const lastSeen = recentFileKeys.get(key);
  if (lastSeen && now - lastSeen < 5000) return true;
  recentFileKeys.set(key, now);
  return false;
}

// ═══════════════════════════════════════════════════════════════
// SCRUB + REGISTER — scrubs files and puts them in registry
// so injected.js can swap them at send time
// ═══════════════════════════════════════════════════════════════
async function scrubAndRegister(files) {
  if (!isEnabled) return 0;
  const supported = Array.from(files).filter(isSupportedFile);
  if (supported.length === 0) return 0;

  const uniqueFiles = supported.filter((file, index, arr) => {
    return arr.findIndex((other) => regKey(other) === regKey(file)) === index;
  });
  const pendingFiles = uniqueFiles.filter((file) => !shouldSkipDuplicateFile(file));
  if (pendingFiles.length === 0) return 0;

  showToast('processing', pendingFiles.length);
  let count = 0;

  for (const file of pendingFiles) {
    try {
      const clean = await scrubFile(file);
      if (clean) {
        cleanRegistry.set(regKey(file), clean);
        cleanRegistry.set(file.name, clean); // fallback by name
        count++;
        console.log(`[CleanSend] ✓ Scrubbed: ${file.name} (${file.size}→${clean.size} bytes)`);

        // PROACTIVELY push to injected.js immediately after scrubbing.
        // Don't wait for a LOOKUP request — Discord reads the file very quickly
        // after the drop event, so we must have it cached in MAIN world already.
        const ab = await clean.arrayBuffer();
        window.postMessage({
          type: 'CLEANSEND_CLEAN_FILE',
          key: regKey(file),
          buffer: ab,
          name: clean.name,
          mimeType: clean.type,
          originalSize: file.size,  // needed for Blob size-matching in XHR.send
        }, '*', [ab]);
      }
    } catch (e) {
      console.warn(`[CleanSend] Failed to scrub ${file.name}:`, e.message);
    }
  }

  if (count > 0) {
    const names = supported.slice(0, 3).map(f => f.name);
    showToast('success', count, names);
    chrome.runtime.sendMessage({ type: 'FILES_SCRUBBED', count });
    chrome.storage.local.get(['scrubCount'], d => {
      chrome.storage.local.set({ scrubCount: (d.scrubCount || 0) + count });
    });
  } else {
    removeToast();
  }

  return count;
}

// ═══════════════════════════════════════════════════════════════
// BRIDGE: answer lookups from injected.js
// ═══════════════════════════════════════════════════════════════
window.addEventListener('message', async (e) => {
  if (e.source !== window) return;

  if (e.data?.type === 'CLEANSEND_LOOKUP') {
    const key = e.data.key;
    const clean = cleanRegistry.get(key);
    if (clean) {
      const ab = await clean.arrayBuffer();
      window.postMessage({
        type: 'CLEANSEND_CLEAN_FILE',
        key,
        buffer: ab,
        name: clean.name,
        mimeType: clean.type,
      }, '*', [ab]);
    }
  }

  if (e.data?.type === 'CLEANSEND_INTERCEPTED') {
    showToast('success', e.data.count, []);
  }
});

// ═══════════════════════════════════════════════════════════════
// INPUT[FILE] WATCHER — works for standard inputs
// ═══════════════════════════════════════════════════════════════
function attachToInput(input) {
  if (input._csAttached) return;
  input._csAttached = true;
  input.addEventListener('change', (e) => {
    if (e.target.files?.length) scrubAndRegister(e.target.files);
  }, true);
  console.log('[CleanSend] Attached to input:', input);
}

// ═══════════════════════════════════════════════════════════════
// DEEP SCAN — finds inputs inside shadow DOM
// Discord, Slack, and many React apps use shadow DOM
// ═══════════════════════════════════════════════════════════════
function deepScan(root) {
  try {
    root.querySelectorAll('input[type="file"]').forEach(attachToInput);
    root.querySelectorAll('*').forEach(el => {
      if (el.shadowRoot) deepScan(el.shadowRoot);
    });
  } catch(e) {}
}

deepScan(document);

// ═══════════════════════════════════════════════════════════════
// MUTATION OBSERVER — catches dynamically added inputs
// including those added inside shadow roots
// ═══════════════════════════════════════════════════════════════
function watchRoot(root) {
  new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('input[type="file"]')) attachToInput(node);
        try { node.querySelectorAll('input[type="file"]').forEach(attachToInput); } catch(e) {}
        // If the added node has a shadowRoot, watch that too
        if (node.shadowRoot) {
          deepScan(node.shadowRoot);
          watchRoot(node.shadowRoot);
        }
      }
    }
  }).observe(root, { childList: true, subtree: true });
}

watchRoot(document);

// ═══════════════════════════════════════════════════════════════
// DRAG AND DROP INTERCEPTION
// Discord primarily uses drag-drop, not input[file] click
// We intercept the 'drop' event before the app sees it
// ═══════════════════════════════════════════════════════════════
document.addEventListener('drop', async (e) => {
  if (!isEnabled) return;
  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const supported = Array.from(files).filter(isSupportedFile);
  if (supported.length === 0) return;
  console.log('[CleanSend] Drop detected:', supported.map(f => f.name));
  await scrubAndRegister(files);
}, true); // capture = fires before Discord's handler

// ═══════════════════════════════════════════════════════════════
// CLIPBOARD PASTE INTERCEPTION
// Discord supports Ctrl+V to paste images
// ═══════════════════════════════════════════════════════════════
document.addEventListener('paste', async (e) => {
  if (!isEnabled) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  const files = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f && isSupportedFile(f)) files.push(f);
    }
  }
  if (files.length > 0) {
    console.log('[CleanSend] Paste detected:', files.map(f => f.name));
    await scrubAndRegister(files);
  }
}, true);

// ═══════════════════════════════════════════════════════════════
// TOAST NOTIFICATION
// ═══════════════════════════════════════════════════════════════
let toastTimer = null;

function showToast(state, count, files = []) {
  removeToast();
  if (toastTimer) clearTimeout(toastTimer);

  const isProc = state === 'processing';
  const border = isProc ? '#5b4fcf' : '#22c55e';
  const titleC = isProc ? '#a78bfa' : '#4ade80';
  const shadow = isProc ? 'rgba(91,79,207,0.5)' : 'rgba(34,197,94,0.4)';
  const icon   = isProc ? '🛡️' : '✅';
  const title  = isProc ? 'CleanSend — Stripping metadata…' : 'Metadata Removed!';
  const sub    = isProc
    ? `Cleaning ${count} file${count > 1 ? 's' : ''} before upload…`
    : `${count} file${count > 1 ? 's' : ''} cleaned — GPS, timestamps & device info removed`;

  const fileLines = files.length
    ? `<div style="margin-top:6px">${files.map(n =>
        `<div style="font-size:10.5px;color:#4b5563;margin-top:2px">📄 ${n}</div>`
      ).join('')}</div>`
    : '';

  const el = document.createElement('div');
  el.id = 'cleansend-toast';
  el.style.cssText = [
    'position:fixed', 'top:20px', 'right:20px', 'z-index:2147483647',
    'background:#08080f', `border:1.5px solid ${border}`,
    'border-radius:14px', 'padding:14px 16px',
    'font-family:-apple-system,"Segoe UI",sans-serif',
    'font-size:13px', 'color:#e8e0ff',
    `box-shadow:0 8px 32px ${shadow},0 2px 12px rgba(0,0,0,0.6)`,
    'display:flex', 'align-items:flex-start', 'gap:11px',
    'max-width:310px', 'min-width:230px',
    'animation:cs-slide-in 0.35s cubic-bezier(0.34,1.56,0.64,1)',
    'pointer-events:auto',
  ].join(';');

  el.innerHTML = `
    <style>
      @keyframes cs-slide-in { from{opacity:0;transform:translateX(20px) scale(0.93)} to{opacity:1;transform:none} }
      @keyframes cs-slide-out{ from{opacity:1;transform:none} to{opacity:0;transform:translateX(20px) scale(0.93)} }
    </style>
    <span style="font-size:21px;flex-shrink:0;margin-top:1px">${icon}</span>
    <div style="flex:1;min-width:0">
      <div style="font-weight:700;color:${titleC};font-size:13px">${title}</div>
      <div style="color:#9ca3af;margin-top:3px;line-height:1.45;font-size:12px">${sub}</div>
      ${fileLines}
    </div>
    <span id="cs-x" style="color:#4b5563;font-size:18px;cursor:pointer;padding:0 0 0 6px;line-height:1;flex-shrink:0" title="Dismiss">×</span>
  `;

  document.body.appendChild(el);
  el.querySelector('#cs-x').addEventListener('click', removeToast);

  if (!isProc) toastTimer = setTimeout(removeToast, 5000);
}

function removeToast() {
  const el = document.getElementById('cleansend-toast');
  if (!el) return;
  el.style.animation = 'cs-slide-out 0.22s ease forwards';
  setTimeout(() => el?.remove(), 230);
}

console.log('[CleanSend] v2 active on', location.hostname);
