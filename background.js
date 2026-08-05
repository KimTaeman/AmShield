// ─── AmShield: Warning Badge & Stats ────────────────────────────────────────

function updateWarningBadge() {
  const today = getDateKey(new Date());

  chrome.storage.local.get(['stats'], (result) => {
    const stats = result.stats || { warnings: [], removed: [], allowed: [] };
    const todayCount = countForDate(stats.warnings, today);

    if (todayCount > 0) {
      chrome.action.setBadgeText({ text: String(todayCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#E17055' });
    } else {
      chrome.storage.local.get(['enabled'], (data) => {
        updateScrubberBadge(data.enabled !== false);
      });
    }
  });
}

function getDateKey(date) {
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
}

function getWeekStart(date) {
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

function countForDate(timestamps, dateKey) {
  return timestamps.filter((ts) => getDateKey(new Date(ts)) === dateKey).length;
}

function countForWeek(timestamps) {
  const weekStart = getWeekStart(new Date()).getTime();
  return timestamps.filter((ts) => ts >= weekStart).length;
}

function incrementStat(stat) {
  chrome.storage.local.get(['stats'], (result) => {
    const stats = result.stats || { warnings: [], removed: [], allowed: [] };
    if (!stats[stat]) stats[stat] = [];
    stats[stat].push(Date.now());

    chrome.storage.local.set({ stats: stats }, () => {
      if (stat === 'warnings') {
        updateWarningBadge();
      }
    });
  });
}

function getStats(period) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['stats'], (result) => {
      const stats = result.stats || { warnings: [], removed: [], allowed: [] };
      const today = getDateKey(new Date());

      let warnings, removed, allowed;

      if (period === 'today') {
        warnings = countForDate(stats.warnings || [], today);
        removed = countForDate(stats.removed || [], today);
        allowed = countForDate(stats.allowed || [], today);
      } else if (period === 'week') {
        warnings = countForWeek(stats.warnings || []);
        removed = countForWeek(stats.removed || []);
        allowed = countForWeek(stats.allowed || []);
      } else {
        warnings = (stats.warnings || []).length;
        removed = (stats.removed || []).length;
        allowed = (stats.allowed || []).length;
      }

      resolve({ warnings, removed, allowed });
    });
  });
}

chrome.alarms.create('midnightReset', {
  when: getNextMidnight(),
  periodInMinutes: 24 * 60
});

function getNextMidnight() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setDate(midnight.getDate() + 1);
  midnight.setHours(0, 0, 0, 0);
  return midnight.getTime();
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'midnightReset') {
    updateWarningBadge();
  }
});

// ─── CleanSend: Metadata Scrubber Badge & State ─────────────────────────────

function updateScrubberBadge(enabled) {
  if (!enabled) {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
  } else {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setBadgeBackgroundColor({ color: '#5b4fcf' });
  }
}

// ─── Message Handling ───────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'incrementStat') {
    incrementStat(message.stat);
    sendResponse({ success: true });
    return false;
  }

  if (message.action === 'getStats') {
    getStats(message.period || 'today').then((stats) => {
      sendResponse(stats);
    });
    return true;
  }

  if (message.action === 'resetBadge') {
    chrome.action.setBadgeText({ text: '' });
    sendResponse({ success: true });
    return false;
  }

  if (message.type === 'FILES_SCRUBBED') {
    chrome.storage.local.get(['scrubCount'], (data) => {
      const newCount = (data.scrubCount || 0) + (message.count || 0);
      chrome.storage.local.set({ scrubCount: newCount });
    });
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
    setTimeout(() => {
      updateWarningBadge();
    }, 2000);
    return false;
  }

  if (message.type === 'SET_ENABLED') {
    chrome.storage.local.set({ enabled: message.enabled });
    updateWarningBadge();
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, { type: 'SET_ENABLED', enabled: message.enabled })
            .catch(() => {});
        }
      }
    });
    return false;
  }

  if (message.type === 'GET_STATS') {
    chrome.storage.local.get(['scrubCount'], (data) => {
      sendResponse({ scrubCount: data.scrubCount || 0 });
    });
    return true;
  }

  return false;
});

// ─── Lifecycle ──────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener((details) => {
  updateWarningBadge();
  chrome.storage.local.get(['stats', 'enabled', 'scrubCount'], (result) => {
    const updates = {};
    if (!result.stats) {
      updates.stats = { warnings: [], removed: [], allowed: [] };
    }
    if (details.reason === 'install') {
      updates.enabled = true;
      updates.scrubCount = 0;
      updates.installedAt = Date.now();
    }
    if (Object.keys(updates).length) {
      chrome.storage.local.set(updates);
    }
  });
});

chrome.runtime.onStartup.addListener(() => {
  updateWarningBadge();
});
