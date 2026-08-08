/**
 * CleanSend — injected.js
 * world: "MAIN", run_at: "document_start"
 *
 * Discord upload flow (confirmed from probe):
 *   1. User attaches file
 *   2. Discord calls file.slice() or passes File directly as Blob to XHR
 *   3. XHR.send(blob) → PUT to Google Cloud Storage
 *
 * Key insight: Discord sends a Blob of size 28040 via XHR.
 * We intercept XHR.send and swap the Blob for our clean version.
 * We also patch File.slice() so any sliced chunks are also clean.
 */

(function () {
  'use strict';
  if (window.__cleansendInjected) return;
  window.__cleansendInjected = true;

  // ── Cache: stores clean file data sent from content.js ───────────────────
  // key = "filename::originalSize" or "filename"
  const cache = new Map();

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    if (e.data?.type === 'CLEANSEND_CLEAN_FILE') {
      const d = e.data;
      const entry = { buffer: d.buffer, name: d.name, mimeType: d.mimeType, originalSize: d.originalSize };
      cache.set(d.key,  entry);
      cache.set(d.name, entry);
      console.log('[CleanSend] Cached clean file:', d.name, '(' + d.buffer.byteLength + ' bytes)');
    }
  });

  function fileKey(f) { return f.name + '::' + f.size; }

  function isTarget(blob) {
    if (!blob) return false;
    const t = (blob.type || '').toLowerCase();
    const n = (blob.name || '').toLowerCase();
    return t.includes('jpeg') || t.includes('jpg') || t.includes('png') || t.includes('pdf')
        || n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.png') || n.endsWith('.pdf');
  }

  // Get clean File from cache by exact key or by name
  function getCleanFile(file) {
    const e = cache.get(fileKey(file)) || cache.get(file.name);
    if (!e) return null;
    try { return new File([e.buffer.slice(0)], e.name, { type: e.mimeType, lastModified: 0 }); }
    catch (_) { return null; }
  }

  // Get clean Blob — for when Discord passes the File as a plain Blob to XHR
  // Match by size since at that point we may not have a filename
  function getCleanBlobBySize(size, type) {
    for (const [, entry] of cache) {
      // Match on original file size OR clean file size (PDF keeps same size)
      if (entry.buffer.byteLength === size || (entry.originalSize && entry.originalSize === size)) {
        try { return new Blob([entry.buffer.slice(0)], { type: type || entry.mimeType }); }
        catch (_) {}
      }
    }
    return null;
  }

  function notify(count) {
    window.postMessage({ type: 'CLEANSEND_INTERCEPTED', count: count }, '*');
  }

  // ── PATCH 1: XHR.send ────────────────────────────────────────────────────
  // PRIMARY intercept for Discord — confirmed via probe
  // Discord does: xhr.send(file) or xhr.send(file.slice(...))
  const _XHRSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    // Case A: body is a File object directly
    if (body instanceof File && isTarget(body)) {
      const clean = getCleanFile(body);
      if (clean) {
        console.log('[CleanSend] ✓ XHR.send(File) intercepted:', body.name);
        notify(1);
        return _XHRSend.call(this, clean);
      }
    }

    // Case B: body is a Blob (Discord passes File as Blob, or sliced chunk)
    // Match by size — this is how we caught it in the probe (Blob 28040)
    if (body instanceof Blob && !(body instanceof File)) {
      const clean = getCleanBlobBySize(body.size, body.type);
      if (clean) {
        console.log('[CleanSend] ✓ XHR.send(Blob) intercepted, size:', body.size);
        notify(1);
        return _XHRSend.call(this, clean);
      }
    }

    // Case C: body is ArrayBuffer (some upload paths)
    if (body instanceof ArrayBuffer) {
      for (const [, entry] of cache) {
        if (entry.buffer.byteLength === body.byteLength) {
          console.log('[CleanSend] ✓ XHR.send(ArrayBuffer) intercepted, size:', body.byteLength);
          notify(1);
          return _XHRSend.call(this, entry.buffer.slice(0));
        }
      }
    }

    return _XHRSend.call(this, body);
  };

  // ── PATCH 2: Blob.prototype.slice ────────────────────────────────────────
  // Discord may call file.slice(0, file.size) to get a Blob before sending
  const _slice = Blob.prototype.slice;
  Blob.prototype.slice = function (start, end, type) {
    if (this instanceof File && isTarget(this)) {
      const clean = getCleanFile(this);
      if (clean) {
        console.log('[CleanSend] ✓ File.slice() intercepted:', this.name);
        return _slice.call(clean, start, end, type);
      }
    }
    return _slice.call(this, start, end, type);
  };

  // ── PATCH 3: Blob.prototype.arrayBuffer ──────────────────────────────────
  const _ab = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = function () {
    if (this instanceof File && isTarget(this)) {
      const clean = getCleanFile(this);
      if (clean) {
        console.log('[CleanSend] ✓ File.arrayBuffer() intercepted:', this.name);
        notify(1);
        return _ab.call(clean);
      }
    }
    return _ab.call(this);
  };

  // ── PATCH 4: Blob.prototype.stream ───────────────────────────────────────
  if (Blob.prototype.stream) {
    const _stream = Blob.prototype.stream;
    Blob.prototype.stream = function () {
      if (this instanceof File && isTarget(this)) {
        const clean = getCleanFile(this);
        if (clean) {
          console.log('[CleanSend] ✓ File.stream() intercepted:', this.name);
          notify(1);
          return _stream.call(clean);
        }
      }
      return _stream.call(this);
    };
  }

  // ── PATCH 5: FileReader ───────────────────────────────────────────────────
  const _FR = window.FileReader;
  class PatchedFileReader extends _FR {
    readAsArrayBuffer(blob) {
      return this._readWithClean(blob, 'readAsArrayBuffer');
    }
    readAsDataURL(blob) {
      return this._readWithClean(blob, 'readAsDataURL');
    }
    readAsBinaryString(blob) {
      return this._readWithClean(blob, 'readAsBinaryString');
    }
    readAsText(blob) {
      return this._readWithClean(blob, 'readAsText');
    }
    _readWithClean(blob, method) {
      if (blob instanceof File && isTarget(blob)) {
        const clean = getCleanFile(blob);
        if (clean) {
          console.log('[CleanSend] ✓ FileReader.' + method + ' intercepted:', blob.name);
          notify(1);
          return super[method](clean);
        }
      }
      return super[method](blob);
    }
  }
  window.FileReader = PatchedFileReader;

  // ── PATCH 6: fetch ────────────────────────────────────────────────────────
  const _fetch = window.fetch;
  window.fetch = async function (input, init) {
    if (init && init.body) {
      var body = init.body;
      var swapped = null;

      if (body instanceof File && isTarget(body)) {
        swapped = getCleanFile(body);
      } else if (body instanceof Blob && !(body instanceof File)) {
        swapped = getCleanBlobBySize(body.size, body.type);
      } else if (body instanceof ArrayBuffer) {
        for (var [, entry] of cache) {
          if (entry.buffer.byteLength === body.byteLength) {
            swapped = entry.buffer.slice(0); break;
          }
        }
      }

      if (swapped) {
        console.log('[CleanSend] ✓ fetch body intercepted');
        notify(1);
        return _fetch.call(this, input, Object.assign({}, init, { body: swapped }));
      }

      // FormData (Gmail, Slack, etc.)
      if (body instanceof FormData) {
        const queue = formDataQueue.get(body);
        if (queue && queue.length > 0) {
          const n = await body._flush();
          if (n > 0) notify(n);
        }
      }
    }
    return _fetch.call(this, input, init);
  };

  // ── PATCH 7: FormData (non-Discord apps) ─────────────────────────────────
  // Patch prototype instead of replacing the constructor — DOM constructors
  // like FormData cannot be subclassed or invoked via .apply() in MAIN world.
  const _append = FormData.prototype.append;
  const _delete = FormData.prototype.delete;
  const formDataQueue = new WeakMap();

  FormData.prototype.append = function (name, value, filename) {
    if (value instanceof File && isTarget(value)) {
      if (!formDataQueue.has(this)) formDataQueue.set(this, []);
      formDataQueue.get(this).push({ name, file: value, filename });
    }
    return filename !== undefined
      ? _append.call(this, name, value, filename)
      : _append.call(this, name, value);
  };

  FormData.prototype._flush = async function () {
    const queue = formDataQueue.get(this) || [];
    let n = 0;
    for (const item of queue) {
      const clean = getCleanFile(item.file);
      if (clean) {
        _delete.call(this, item.name);
        _append.call(this, item.name, clean, item.filename || clean.name);
        n++;
      }
    }
    formDataQueue.set(this, []);
    return n;
  };

  FormData.prototype._resolveCleanFiles = function () {
    return this._flush();
  };

  console.log('[CleanSend] ✓ All patches applied (XHR.send, Blob.slice, arrayBuffer, stream, FileReader, fetch, FormData)');
})();
