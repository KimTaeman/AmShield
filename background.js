/**
 * CleanSend — Background Service Worker
 * Manages state, badge, and inter-component messaging.
 */

'use strict';

// ─── Badge Management ─────────────────────────────────────────────────────────

chrome.storage.local.get(['scrubCount', 'enabled'], (data) => {
  const enabled = data.enabled !== false;
  updateBadge(enabled);
});

function updateBadge(enabled) {
  if (!enabled) {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
  } else {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setBadgeBackgroundColor({ color: '#5b4fcf' });
  }
}

// ─── Message Handling ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'FILES_SCRUBBED') {
    chrome.storage.local.get(['scrubCount'], (data) => {
      const newCount = (data.scrubCount || 0) + (msg.count || 0);
      chrome.storage.local.set({ scrubCount: newCount });
    });
    // Flash badge green briefly
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
    setTimeout(() => {
      chrome.storage.local.get(['enabled'], (data) => {
        updateBadge(data.enabled !== false);
      });
    }, 2000);
  }

  if (msg.type === 'SET_ENABLED') {
    chrome.storage.local.set({ enabled: msg.enabled });
    updateBadge(msg.enabled);
    // Forward to all tabs
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, { type: 'SET_ENABLED', enabled: msg.enabled })
            .catch(() => {});
        }
      }
    });
  }

  if (msg.type === 'GET_STATS') {
    chrome.storage.local.get(['scrubCount'], (data) => {
      sendResponse({ scrubCount: data.scrubCount || 0 });
    });
    return true; // keep channel open for async response
  }
});

// ─── Install Handler ──────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    chrome.storage.local.set({ enabled: true, scrubCount: 0, installedAt: Date.now() });
  }
});
