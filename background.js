function updateBadge() {
  const today = getDateKey(new Date());

  chrome.storage.local.get(['stats'], (result) => {
    const stats = result.stats || { warnings: [], removed: [], allowed: [] };
    const todayCount = countForDate(stats.warnings, today);

    if (todayCount > 0) {
      chrome.action.setBadgeText({ text: String(todayCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#E17055' });
    } else {
      chrome.action.setBadgeText({ text: '' });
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
        updateBadge();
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

  return false;
});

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
    updateBadge();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  updateBadge();
  chrome.storage.local.get(['stats'], (result) => {
    if (!result.stats) {
      chrome.storage.local.set({
        stats: { warnings: [], removed: [], allowed: [] }
      });
    }
  });
});

chrome.runtime.onStartup.addListener(() => {
  updateBadge();
});
