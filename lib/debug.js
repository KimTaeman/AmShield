/**
 * CleanSend DEBUG — paste this in Discord's console to diagnose
 * what upload mechanism Discord uses
 */

console.log('%c[CleanSend Debug]', 'color:#a78bfa;font-weight:bold', 'Starting Discord upload diagnostics...');

// 1. Check if injected.js loaded
console.log('injected.js active:', window.__cleansendInjected === true);

// 2. Check if FormData is patched
const fd = new FormData();
console.log('FormData patched:', typeof fd._resolveCleanFiles === 'function');

// 3. Check if fetch is patched
console.log('fetch patched:', window.fetch.toString().includes('PatchedFormData') || window.fetch !== window.fetch.prototype);

// 4. Find ALL file inputs including inside shadow DOM
function findAllFileInputs(root = document) {
  const inputs = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.tagName === 'INPUT' && node.type === 'file') inputs.push(node);
    if (node.shadowRoot) inputs.push(...findAllFileInputs(node.shadowRoot));
  }
  return inputs;
}
const allInputs = findAllFileInputs();
console.log('File inputs found (incl. shadow DOM):', allInputs.length);
allInputs.forEach((inp, i) => {
  console.log(`  Input ${i}:`, inp, '| attached:', inp._csAttached === true);
});

// 5. Monitor XHR in real time
const origOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function(method, url, ...args) {
  if (url && (url.includes('attach') || url.includes('upload') || url.includes('media'))) {
    console.log('%c[XHR Upload detected]', 'color:#fbbf24', method, url);
  }
  return origOpen.call(this, method, url, ...args);
};

// 6. Monitor fetch in real time
const origFetch = window.fetch;
window.fetch = function(input, init) {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (url.includes('attach') || url.includes('upload') || url.includes('media') || url.includes('discord')) {
    console.log('%c[Fetch Upload detected]', 'color:#4ade80', url, init?.method);
    if (init?.body instanceof FormData) {
      console.log('  → Has FormData body');
      for (const [k, v] of init.body.entries()) {
        if (v instanceof File) console.log(`  → File: ${v.name} (${v.size} bytes)`);
      }
    }
  }
  return origFetch.call(this, input, init);
};

console.log('%c[CleanSend Debug]', 'color:#a78bfa;font-weight:bold', 'Now attach a file in Discord and watch the logs above ↑');
