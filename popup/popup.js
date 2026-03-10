/**
 * AmShield — Popup Script
 * Handles parent setup, dashboard, and local storage.
 * Data is stored in chrome.storage.local which is sandboxed per-extension.
 */

(function () {
  'use strict';

  // ── Storage wrappers ──────────────────────────────────────────────────

  function saveProtectedInfo(info) {
    return new Promise(function (resolve, reject) {
      // Clean up legacy encrypted data and key if present
      chrome.storage.local.remove(['protectedInfoEncrypted', 'AmShield_key']);

      chrome.storage.local.set({ protectedInfo: info }, function () {
        if (chrome.runtime.lastError) {
          return reject(chrome.runtime.lastError);
        }
        resolve();
      });
    });
  }

  function loadProtectedInfo() {
    return new Promise(function (resolve) {
      chrome.storage.local.get(['protectedInfo'], function (result) {
        if (chrome.runtime.lastError) {
          return resolve(null);
        }
        resolve((result && result.protectedInfo) || null);
      });
    });
  }

  // ── DOM References ─────────────────────────────────────────────────────
  var setupScreen = document.getElementById('setupScreen');
  var dashboardScreen = document.getElementById('dashboardScreen');
  var setupForm = document.getElementById('setupForm');
  var enableToggle = document.getElementById('enableToggle');

  var firstNameInput = document.getElementById('firstName');
  var lastNameInput = document.getElementById('lastName');
  var addressInput = document.getElementById('address');
  var schoolInput = document.getElementById('school');
  var emailInput = document.getElementById('email');
  var phonesContainer = document.getElementById('phonesContainer');
  var familyContainer = document.getElementById('familyContainer');
  var customContainer = document.getElementById('customContainer');

  var statWarnings = document.getElementById('statWarnings');
  var statRemoved = document.getElementById('statRemoved');
  var statAllowed = document.getElementById('statAllowed');
  var editInfoBtn = document.getElementById('editInfoBtn');
  var resetStatsBtn = document.getElementById('resetStatsBtn');
  var statsTabs = document.querySelectorAll('.stats-tab');
  var privacyBadge = document.getElementById('privacyBadge');
  var editAccess = document.getElementById('editAccess');

  var currentStatPeriod = 'today';
  var extensionEnabled = true;

  // ── Hidden edit button: triple-click the privacy badge ─────────────────
  var badgeClickCount = 0;
  var badgeClickTimer = null;

  if (privacyBadge) {
    privacyBadge.addEventListener('click', function () {
      badgeClickCount++;
      if (badgeClickTimer) clearTimeout(badgeClickTimer);
      badgeClickTimer = setTimeout(function () { badgeClickCount = 0; }, 800);

      if (badgeClickCount >= 3) {
        badgeClickCount = 0;
        if (editAccess) editAccess.style.display = 'block';
      }
    });
  }

  // ── Initialize ─────────────────────────────────────────────────────────

  chrome.storage.local.get(['extensionEnabled'], function (result) {
    extensionEnabled = result.extensionEnabled !== false;
    enableToggle.checked = extensionEnabled;
  });

  loadProtectedInfo().then(function (info) {
    if (info && hasAnyData(info)) {
      showDashboard();
      loadStats(currentStatPeriod);
    } else {
      showSetup();
    }
  }).catch(function () {
    showSetup();
  });

  // ── Enable/Disable toggle ──────────────────────────────────────────────

  enableToggle.addEventListener('change', function () {
    extensionEnabled = enableToggle.checked;
    chrome.storage.local.set({ extensionEnabled: extensionEnabled });
  });

  // ── Screen switching ───────────────────────────────────────────────────

  function showSetup(populateExisting) {
    setupScreen.style.display = 'block';
    dashboardScreen.style.display = 'none';

    if (populateExisting) {
      loadProtectedInfo().then(function (info) {
        if (info) populateForm(info);
      });
    }
  }

  function showDashboard() {
    setupScreen.style.display = 'none';
    dashboardScreen.style.display = 'block';
    if (editAccess) editAccess.style.display = 'none';
  }

  // ── Multi-input add buttons ────────────────────────────────────────────

  var ADD_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

  document.addEventListener('click', function (e) {
    var addBtn = e.target.closest('.btn-add');
    if (!addBtn) return;

    var target = addBtn.dataset.target;
    var container, className, placeholder;

    if (target === 'phone') {
      container = phonesContainer;
      className = 'phone-input';
      placeholder = 'Another phone number';
    } else if (target === 'family') {
      container = familyContainer;
      className = 'family-input';
      placeholder = 'Another family member';
    } else if (target === 'custom') {
      container = customContainer;
      className = 'custom-input';
      placeholder = 'Another word/phrase';
    } else {
      return;
    }

    var row = document.createElement('div');
    row.className = 'multi-input-row';
    row.innerHTML =
      '<input type="text" class="' + className + '" placeholder="' + placeholder + '">' +
      '<button type="button" class="btn-add" data-target="' + target + '" title="Add another">' + ADD_ICON + '</button>';
    container.appendChild(row);
  });

  // ── Form submission ────────────────────────────────────────────────────

  setupForm.addEventListener('submit', function (e) {
    e.preventDefault();

    var protectedInfo = {
      firstName: firstNameInput.value.trim(),
      lastName: lastNameInput.value.trim(),
      address: addressInput.value.trim(),
      school: schoolInput.value.trim(),
      email: emailInput.value.trim(),
      phones: getMultiValues('.phone-input'),
      familyMembers: getMultiValues('.family-input'),
      customPhrases: getMultiValues('.custom-input')
    };

    if (!hasAnyData(protectedInfo)) {
      showStatusMessage('Please enter at least one item to protect.', false);
      return;
    }

    saveProtectedInfo(protectedInfo).then(function () {
      showStatusMessage('Saved. AmShield is active.', true);
      setTimeout(function () {
        window.close();
      }, 800);
    }).catch(function (err) {
      showStatusMessage('Error saving: ' + err.message, false);
    });
  });

  // ── Helpers ────────────────────────────────────────────────────────────

  function getMultiValues(selector) {
    var inputs = document.querySelectorAll(selector);
    var values = [];
    for (var i = 0; i < inputs.length; i++) {
      var val = inputs[i].value.trim();
      if (val) values.push(val);
    }
    return values;
  }

  function hasAnyData(info) {
    return !!(
      info.firstName || info.lastName || info.address || info.school || info.email ||
      (info.phones && info.phones.length > 0) ||
      (info.familyMembers && info.familyMembers.length > 0) ||
      (info.customPhrases && info.customPhrases.length > 0)
    );
  }

  function populateForm(info) {
    firstNameInput.value = info.firstName || '';
    lastNameInput.value = info.lastName || '';
    addressInput.value = info.address || '';
    schoolInput.value = info.school || '';
    emailInput.value = info.email || '';
    populateMultiInputs(phonesContainer, info.phones || [], 'phone-input', 'phone', 'Phone number');
    populateMultiInputs(familyContainer, info.familyMembers || [], 'family-input', 'family', 'Family member');
    populateMultiInputs(customContainer, info.customPhrases || [], 'custom-input', 'custom', 'Word/phrase');
  }

  function populateMultiInputs(container, values, className, target, placeholderBase) {
    container.innerHTML = '';
    var items = values.length > 0 ? values : [''];
    for (var i = 0; i < items.length; i++) {
      var row = document.createElement('div');
      row.className = 'multi-input-row';
      var placeholder = i === 0 ? placeholderBase : 'Another ' + placeholderBase.toLowerCase();
      row.innerHTML =
        '<input type="text" class="' + className + '" placeholder="' + placeholder + '" value="' + escapeAttr(items[i]) + '">' +
        '<button type="button" class="btn-add" data-target="' + target + '" title="Add another">' + ADD_ICON + '</button>';
      container.appendChild(row);
    }
  }

  function escapeAttr(str) {
    var el = document.createElement('span');
    el.textContent = str;
    return el.innerHTML.replace(/"/g, '&quot;');
  }

  function showStatusMessage(text, isSuccess) {
    var existing = document.querySelector('.status-message');
    if (existing) existing.remove();

    var msg = document.createElement('div');
    msg.className = 'status-message' + (isSuccess ? ' success' : '');
    msg.textContent = text;
    setupForm.appendChild(msg);
    setTimeout(function () { msg.remove(); }, 3000);
  }

  // ── Stats ──────────────────────────────────────────────────────────────

  function loadStats(period) {
    chrome.runtime.sendMessage({ action: 'getStats', period: period }, function (response) {
      if (chrome.runtime.lastError || !response) {
        statWarnings.textContent = '0';
        statRemoved.textContent = '0';
        statAllowed.textContent = '0';
        return;
      }
      statWarnings.textContent = response.warnings || 0;
      statRemoved.textContent = response.removed || 0;
      statAllowed.textContent = response.allowed || 0;
    });
  }

  for (var t = 0; t < statsTabs.length; t++) {
    statsTabs[t].addEventListener('click', function () {
      for (var j = 0; j < statsTabs.length; j++) statsTabs[j].classList.remove('active');
      this.classList.add('active');
      currentStatPeriod = this.dataset.period;
      loadStats(currentStatPeriod);
    });
  }

  // ── Dashboard actions ──────────────────────────────────────────────────

  editInfoBtn.addEventListener('click', function () {
    showSetup(true);
    document.getElementById('saveBtn').innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M12.67 2H3.33A1.33 1.33 0 002 3.33v9.34A1.33 1.33 0 003.33 14h9.34A1.33 1.33 0 0014 12.67V5.33L10.67 2z" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.33 14v-4H4.67v4" stroke="currentColor" stroke-width="1.2"/><path d="M4.67 2v3.33h4" stroke="currentColor" stroke-width="1.2"/></svg>' +
      ' Update Protected Info';
  });

  resetStatsBtn.addEventListener('click', function () {
    if (confirm('Reset all stats? This cannot be undone.')) {
      chrome.storage.local.set({
        stats: { warnings: [], removed: [], allowed: [] }
      }, function () {
        loadStats(currentStatPeriod);
      });
      chrome.runtime.sendMessage({ action: 'resetBadge' });
    }
  });
})();
