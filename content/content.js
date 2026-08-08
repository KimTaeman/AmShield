(function () {
  'use strict';

  if (window.__AmShieldLoaded) return;
  window.__AmShieldLoaded = true;

  var protectedInfo = null;
  var extensionEnabled = true;
  var processedFields = new WeakSet();
  var fieldTimers = new WeakMap();
  var fieldStates = new WeakMap();
  var formBlockCounts = new WeakMap();
  var allowedPII = new Set();

  var PII_PATTERNS = {
    phone: [
      /\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}/,
      /\+?\d{1,3}[\s.\-]?\d{2,4}[\s.\-]?\d{3,4}[\s.\-]?\d{3,4}/,
      /0\d{1,2}[\s.\-]?\d{3,4}[\s.\-]?\d{4}/,
      /\b\d{8,12}\b/
    ],
    email: [
      /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/
    ],
    age: [
      /\bi'?\s*a?m\s+(\d{1,2})\b/i,
      /\bage[:\s]+(\d{1,2})\b/i,
      /\b(\d{1,2})\s*years?\s*old\b/i,
      /\b(\d{1,2})\s*y\.?o\.?\b/i,
      /\bborn\s+(?:in\s+)?(\d{4})\b/i
    ],
    address: [
      /\b\d{1,5}\s+[A-Za-z]+(?:\s+[A-Za-z]+)*\s+(?:St(?:reet)?|Ave(?:nue)?|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Rd|Road|Way|Ct|Court|Pl(?:ace)?|Cir(?:cle)?)\b\.?/i,
      /\b\d{5}(?:-\d{4})?\b/,
      /\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/i
    ],
    location: [
      /\bi\s+live\s+(?:in|at|on)\b/i,
      /\bmy\s+address\s+is\b/i,
      /\bi(?:'|\u2019)?m\s+located\s+(?:in|at)\b/i,
      /\bi(?:'|\u2019)?m\s+from\b/i
    ],
    school: [
      /\b[A-Za-z]+(?:\s+[A-Za-z]+)*\s+(?:school|academy|elementary|middle\s+school|high\s+school|junior\s+high|preparatory|prep)\b/i,
      /\b(?:school|academy|elementary|middle\s+school|high\s+school)\b/i
    ]
  };

  var TYPE_LABELS = {
    name: 'real name',
    phone: 'phone number',
    email: 'email address',
    age: 'age',
    address: 'home address',
    location: 'home address',
    school: 'school name',
    custom: 'personal information',
    family: 'family member name'
  };

  var configLoaded = false;

  function loadProtectedInfo(callback) {
    try {
      chrome.storage.local.get(['protectedInfo', 'extensionEnabled'], function (result) {
        if (chrome.runtime.lastError) {
          configLoaded = true;
          if (callback) callback();
          return;
        }
        protectedInfo = result.protectedInfo || null;
        extensionEnabled = result.extensionEnabled !== false;
        configLoaded = true;
        if (callback) callback();
      });
    } catch (e) {
      configLoaded = true;
      if (callback) callback();
    }
  }

  loadProtectedInfo();

  try {
    chrome.storage.onChanged.addListener(function (changes) {
      if (changes.protectedInfo) {
        protectedInfo = changes.protectedInfo.newValue || null;
      }
      if (changes.extensionEnabled) {
        extensionEnabled = changes.extensionEnabled.newValue !== false;
      }
    });
  } catch (e) {}

  function isLoginForm(field) {
    var form = field.closest ? field.closest('form') : null;
    if (!form) return false;
    var hasPassword = form.querySelector('input[type="password"]');
    if (hasPassword) return true;
    var action = (form.getAttribute('action') || '').toLowerCase();
    if (/login|signin|sign-in|auth/.test(action)) return true;
    return false;
  }

  function isKnownSignInPage() {
    var host = window.location.hostname.toLowerCase();
    var signInDomains = [
      'accounts.google.com', 'login.microsoftonline.com',
      'appleid.apple.com', 'login.yahoo.com',
      'auth0.com', 'login.live.com'
    ];
    return signInDomains.some(function (d) { return host.indexOf(d) !== -1; });
  }

  function getFieldRiskLevel(field) {
    if (isKnownSignInPage()) return 'low';
    if (isLoginForm(field)) return 'low';

    var tag = field.tagName ? field.tagName.toLowerCase() : '';
    var type = (field.getAttribute ? field.getAttribute('type') : '') || '';
    type = type.toLowerCase();
    var name = ((field.getAttribute ? field.getAttribute('name') : '') || '').toLowerCase();
    var placeholder = ((field.getAttribute ? field.getAttribute('placeholder') : '') || '').toLowerCase();
    var id = ((field.getAttribute ? field.getAttribute('id') : '') || '').toLowerCase();
    var ariaLabel = ((field.getAttribute ? field.getAttribute('aria-label') : '') || '').toLowerCase();
    var className = (typeof field.className === 'string' ? field.className : '').toLowerCase();
    var role = ((field.getAttribute ? field.getAttribute('role') : '') || '').toLowerCase();

    var allAttrs = [name, placeholder, id, ariaLabel, className, role].join(' ');

    var highRiskKeywords = [
      'chat', 'message', 'comment', 'reply', 'post', 'tweet', 'status',
      'bio', 'about', 'description', 'compose', 'write', 'say',
      'discuss', 'forum', 'feed', 'story', 'caption'
    ];
    for (var i = 0; i < highRiskKeywords.length; i++) {
      if (allAttrs.indexOf(highRiskKeywords[i]) !== -1) return 'high';
    }
    if (tag === 'textarea') return 'high';
    if (field.getAttribute && field.getAttribute('contenteditable') === 'true') return 'high';
    if (field.isContentEditable) return 'high';
    if (role === 'textbox') return 'high';

    var mediumRiskKeywords = ['search', 'query', 'find', 'signup', 'register', 'profile', 'account'];
    for (var j = 0; j < mediumRiskKeywords.length; j++) {
      if (allAttrs.indexOf(mediumRiskKeywords[j]) !== -1) return 'medium';
    }
    if (type === 'search') return 'medium';

    return 'high';
  }

  function normalize(str) {
    return str.toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function getFieldState(field) {
    if (!field) return null;
    if (!fieldStates.has(field)) {
      fieldStates.set(field, {
        resolvedText: null,
        activeWarningText: null,
        activeWarning: false,
        blocked: false,
        lastCheckedText: ''
      });
    }
    return fieldStates.get(field);
  }

  function normalizeFieldText(text) {
    if (text === null || text === undefined) return '';
    return normalize(String(text));
  }

  function clearFieldTimer(field) {
    if (!field || !fieldTimers.has(field)) return;
    clearTimeout(fieldTimers.get(field));
    fieldTimers.delete(field);
  }

  function shouldSkipWarning(field, text) {
    var state = getFieldState(field);
    if (!state) return false;

    var normalizedText = normalizeFieldText(text);
    if (!normalizedText) return true;
    if (state.resolvedText && state.resolvedText === normalizedText) return true;
    if (state.activeWarning && state.activeWarningText && state.activeWarningText === normalizedText) return true;
    return false;
  }

  function markResolvedState(field, text) {
    var state = getFieldState(field);
    if (!state) return;
    state.resolvedText = normalizeFieldText(text);
    state.activeWarning = false;
    state.activeWarningText = null;
    state.lastCheckedText = normalizeFieldText(text);
  }

  function detectAllMatches(text) {
    var matches = [];
    var seenTypes = {};

    if (protectedInfo && normalize(text).length >= 2) {
      var normalizedText = normalize(text);

      var names = [];
      if (protectedInfo.firstName) names.push(protectedInfo.firstName);
      if (protectedInfo.lastName) names.push(protectedInfo.lastName);
      if (protectedInfo.firstName && protectedInfo.lastName) {
        names.push(protectedInfo.firstName + ' ' + protectedInfo.lastName);
      }
      for (var n = 0; n < names.length; n++) {
        var normalizedName = normalize(names[n]);
        if (normalizedName.length < 2) continue;
        if (normalizedText.indexOf(normalizedName) !== -1 || normalizedName.indexOf(normalizedText) !== -1) {
          if (normalizedText.length >= Math.min(3, normalizedName.length)) {
            if (!seenTypes['name']) { seenTypes['name'] = true; matches.push({ type: 'name', matched: names[n] }); }
            break;
          }
        }
      }

      if (protectedInfo.address && !seenTypes['address']) {
        var normalizedAddr = normalize(protectedInfo.address);
        if (normalizedAddr.length >= 3) {
          var addrParts = normalizedAddr.split(/[,\s]+/).filter(function (p) { return p.length > 2; });
          var addrFound = false;
          for (var a = 0; a < addrParts.length; a++) {
            if (normalizedText.indexOf(addrParts[a]) !== -1 && addrParts[a].length >= 4) { addrFound = true; break; }
          }
          if (!addrFound) addrFound = normalizedText.indexOf(normalizedAddr) !== -1;
          if (addrFound) { seenTypes['address'] = true; matches.push({ type: 'address', matched: protectedInfo.address }); }
        }
      }

      if (protectedInfo.school && !seenTypes['school']) {
        var normalizedSchool = normalize(protectedInfo.school);
        if (normalizedSchool.length >= 3 && normalizedText.length >= 3) {
          if (normalizedText.indexOf(normalizedSchool) !== -1 || normalizedSchool.indexOf(normalizedText) !== -1) {
            seenTypes['school'] = true; matches.push({ type: 'school', matched: protectedInfo.school });
          }
        }
      }

      if (protectedInfo.phones && protectedInfo.phones.length > 0 && !seenTypes['phone']) {
        var digitsInText = normalizedText.replace(/\D/g, '');
        for (var p = 0; p < protectedInfo.phones.length; p++) {
          var phoneDigits = protectedInfo.phones[p].replace(/\D/g, '');
          if (phoneDigits.length >= 7 && digitsInText.indexOf(phoneDigits) !== -1) {
            seenTypes['phone'] = true; matches.push({ type: 'phone', matched: protectedInfo.phones[p] }); break;
          }
        }
      }

      if (protectedInfo.email && !seenTypes['email']) {
        if (normalizedText.indexOf(normalize(protectedInfo.email)) !== -1) {
          seenTypes['email'] = true; matches.push({ type: 'email', matched: protectedInfo.email });
        }
      }

      if (protectedInfo.familyMembers && protectedInfo.familyMembers.length > 0 && !seenTypes['family']) {
        for (var f = 0; f < protectedInfo.familyMembers.length; f++) {
          var normalizedMember = normalize(protectedInfo.familyMembers[f]);
          if (normalizedMember.length >= 2 && normalizedText.indexOf(normalizedMember) !== -1 && normalizedText.length >= Math.min(3, normalizedMember.length)) {
            seenTypes['family'] = true; matches.push({ type: 'family', matched: protectedInfo.familyMembers[f] }); break;
          }
        }
      }

      if (protectedInfo.customPhrases && protectedInfo.customPhrases.length > 0 && !seenTypes['custom']) {
        for (var c = 0; c < protectedInfo.customPhrases.length; c++) {
          var normalizedPhrase = normalize(protectedInfo.customPhrases[c]);
          if (normalizedPhrase.length >= 2 && normalizedText.indexOf(normalizedPhrase) !== -1) {
            seenTypes['custom'] = true; matches.push({ type: 'custom', matched: protectedInfo.customPhrases[c] }); break;
          }
        }
      }
    }

    if (text.length >= 3) {
      var types = Object.keys(PII_PATTERNS);
      for (var t = 0; t < types.length; t++) {
        var type = types[t];
        if (seenTypes[type]) continue;
        var patterns = PII_PATTERNS[type];
        for (var pi = 0; pi < patterns.length; pi++) {
          var match = text.match(patterns[pi]);
          if (match) {
            if (type === 'age' && match[1]) {
              var num = parseInt(match[1], 10);
              if (match[1].length === 4) {
                var currentYear = new Date().getFullYear();
                if (num < currentYear - 18 || num > currentYear) continue;
              } else {
                if (num < 3 || num > 17) continue;
              }
            }
            seenTypes[type] = true;
            matches.push({ type: type, matched: match[0] });
            break;
          }
        }
      }
    }

    return matches;
  }

  function detectSensitiveInfo(text) {
    var matches = detectAllMatches(text);
    if (!matches || matches.length === 0) return null;
    var filtered = matches.filter(function (match) {
      return !allowedPII.has(normalize(match.matched));
    });
    if (filtered.length === 0) return [];
    return filtered;
  }

  function getFieldValue(field) {
    if (field.isContentEditable) {
      return field.textContent || field.innerText || '';
    }
    return field.value || '';
  }

  function clearFieldValue(field) {
    if (field.isContentEditable) {
      field.textContent = '';
    } else {
      field.value = '';
      var nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value'
      );
      if (nativeInputValueSetter && nativeInputValueSetter.set) {
        nativeInputValueSetter.set.call(field, '');
      }
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function addWarningHighlight(field) {
    field.dataset.AmShieldOriginalBoxShadow = field.style.boxShadow || '';
    field.dataset.AmShieldOriginalOutline = field.style.outline || '';
    field.style.setProperty('box-shadow', '0 0 0 3px rgba(225, 112, 85, 0.6)', 'important');
    field.style.setProperty('outline', '2px solid #E17055', 'important');
  }

  function removeWarningHighlight(field) {
    field.style.boxShadow = field.dataset.AmShieldOriginalBoxShadow || '';
    field.style.outline = field.dataset.AmShieldOriginalOutline || '';
    delete field.dataset.AmShieldOriginalBoxShadow;
    delete field.dataset.AmShieldOriginalOutline;
  }

  function blockSubmission(field) {
    var state = getFieldState(field);
    if (!state || state.blocked) return;
    state.blocked = true;

    var form = field.closest ? field.closest('form') : null;
    if (form) {
      var formState = formBlockCounts.get(form);
      if (!formState) {
        formState = { count: 0 };
        formBlockCounts.set(form, formState);
      }
      formState.count += 1;
      if (formState.count === 1) {
        form.dataset.AmShieldBlocked = 'true';
        form.addEventListener('submit', handleBlockedSubmit, true);
      }
    }

    field.dataset.AmShieldBlocked = 'true';
    field.addEventListener('keydown', handleBlockedKeydown, true);
  }

  function unblockSubmission(field) {
    var state = getFieldState(field);
    if (!state || !state.blocked) return;
    state.blocked = false;

    var form = field.closest ? field.closest('form') : null;
    if (form) {
      var formState = formBlockCounts.get(form);
      if (formState) {
        formState.count = Math.max(0, formState.count - 1);
        if (formState.count === 0) {
          delete form.dataset.AmShieldBlocked;
          form.removeEventListener('submit', handleBlockedSubmit, true);
          formBlockCounts.delete(form);
        }
      }
    }

    delete field.dataset.AmShieldBlocked;
    field.removeEventListener('keydown', handleBlockedKeydown, true);
  }

  function handleBlockedSubmit(e) {
    var form = e.currentTarget || e.target;
    if (form && form.dataset.AmShieldBlocked === 'true') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  function handleBlockedKeydown(e) {
    if (e.key === 'Enter' && e.target && e.target.dataset.AmShieldBlocked === 'true') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  function handleInput(e) {
    if (!extensionEnabled) return;

    var field = e.target || e;

    if (fieldTimers.has(field)) {
      clearTimeout(fieldTimers.get(field));
    }

    var text = getFieldValue(field);
    var normalizedText = normalizeFieldText(text);
    if (!normalizedText || normalizedText.length < 2) {
      var resetState = getFieldState(field);
      if (resetState) {
        resetState.lastCheckedText = '';
        resetState.activeWarning = false;
        resetState.activeWarningText = null;
      }
      return;
    }

    fieldTimers.set(field, setTimeout(function () {
      var latestText = getFieldValue(field);
      var latestNormalizedText = normalizeFieldText(latestText);
      if (latestNormalizedText && latestNormalizedText.length >= 2) {
        processField(field, latestText);
      }
    }, 500));
  }

  function processField(field, text) {
    var state = getFieldState(field);
    if (!state) return;

    var normalizedText = normalizeFieldText(text);
    var currentState = getFieldState(field);
    if (currentState && currentState.activeWarning && currentState.activeWarningText && currentState.activeWarningText !== normalizedText) {
      currentState.activeWarning = false;
      currentState.activeWarningText = null;
    }
    if (currentState && currentState.resolvedText && currentState.resolvedText === normalizedText) {
      return;
    }
    if (shouldSkipWarning(field, normalizedText)) return;

    if (!configLoaded) {
      loadProtectedInfo(function () {
        processField(field, getFieldValue(field));
      });
      return;
    }

    var riskLevel = getFieldRiskLevel(field);
    if (riskLevel === 'low') return;

    var detections = detectSensitiveInfo(text);
    if (!detections) return;

    var pendingDetections = detections.filter(function (detection) {
      return !allowedPII.has(normalize(detection.matched));
    });
    if (pendingDetections.length === 0) return;

    var typeLabels = [];
    for (var d = 0; d < pendingDetections.length; d++) {
      var label = TYPE_LABELS[pendingDetections[d].type] || 'personal information';
      if (typeLabels.indexOf(label) === -1) typeLabels.push(label);
    }
    var typeLabel = typeLabels.join(', ');

    state.activeWarning = true;
    state.activeWarningText = normalizedText;
    state.lastCheckedText = normalizedText;
    addWarningHighlight(field);
    blockSubmission(field);

    try {
      chrome.runtime.sendMessage({ action: 'incrementStat', stat: 'warnings' });
    } catch (e) {}

    if (window.__AmShieldOverlay) {
      window.__AmShieldOverlay.show(typeLabel, {
        onRemove: function () {
          clearFieldTimer(field);
          markResolvedState(field, state.activeWarningText || getFieldValue(field));
          clearFieldValue(field);
          removeWarningHighlight(field);
          unblockSubmission(field);
          try { chrome.runtime.sendMessage({ action: 'incrementStat', stat: 'removed' }); } catch (e) {}
        },
        onAllow: function () {
          clearFieldTimer(field);
          for (var a = 0; a < pendingDetections.length; a++) {
            allowedPII.add(normalize(pendingDetections[a].matched));
          }
          markResolvedState(field, state.activeWarningText || getFieldValue(field));
          removeWarningHighlight(field);
          unblockSubmission(field);
          try { chrome.runtime.sendMessage({ action: 'incrementStat', stat: 'allowed' }); } catch (e) {}
        },
        onClose: function () {
          clearFieldTimer(field);
          var closeText = state.activeWarningText || getFieldValue(field);
          markResolvedState(field, closeText);
          removeWarningHighlight(field);
          unblockSubmission(field);
          state.activeWarning = false;
          state.activeWarningText = null;
        }
      });
    }
  }

  function isInputField(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();

    if (tag === 'textarea') return true;
    if (tag === 'input') {
      var type = (el.getAttribute('type') || 'text').toLowerCase();
      return ['text', 'search', 'email', 'tel', 'url', ''].indexOf(type) !== -1;
    }
    if (el.isContentEditable) return true;
    if (el.getAttribute && el.getAttribute('contenteditable') === 'true') return true;
    if (el.getAttribute && el.getAttribute('role') === 'textbox') return true;

    return false;
  }

  function attachListener(field) {
    if (processedFields.has(field)) return;
    processedFields.add(field);

    field.addEventListener('input', handleInput, false);

    if (field.isContentEditable) {
      field.addEventListener('keyup', handleInput, false);
      field.addEventListener('paste', function () {
        setTimeout(function () { handleInput({ target: field }); }, 100);
      }, false);
    }
  }

  function scanAndAttach(root) {
    if (!root) return;
    if (!root.querySelectorAll) return;

    var selectors = [
      'input[type="text"]',
      'input[type="search"]',
      'input[type="email"]',
      'input[type="tel"]',
      'input[type="url"]',
      'input:not([type])',
      'textarea',
      '[contenteditable="true"]',
      '[role="textbox"]'
    ];

    var inputs = root.querySelectorAll(selectors.join(', '));
    for (var i = 0; i < inputs.length; i++) {
      attachListener(inputs[i]);
    }

    if (root.tagName && isInputField(root)) {
      attachListener(root);
    }

    try {
      var children = root.children;
      if (children) {
        for (var j = 0; j < children.length; j++) {
          if (children[j].shadowRoot) {
            scanAndAttach(children[j].shadowRoot);
          }
        }
      }
    } catch (e) {}
  }

  var mutationTimer = null;
  var pendingNodes = [];

  var observer = new MutationObserver(function (mutations) {
    for (var m = 0; m < mutations.length; m++) {
      var mutation = mutations[m];
      if (mutation.addedNodes) {
        for (var n = 0; n < mutation.addedNodes.length; n++) {
          var node = mutation.addedNodes[n];
          if (node.nodeType === Node.ELEMENT_NODE) pendingNodes.push(node);
        }
      }
      if (mutation.type === 'attributes' && isInputField(mutation.target)) {
        pendingNodes.push(mutation.target);
      }
    }

    if (!mutationTimer) {
      mutationTimer = setTimeout(function () {
        var nodes = pendingNodes;
        pendingNodes = [];
        mutationTimer = null;
        for (var i = 0; i < nodes.length; i++) {
          scanAndAttach(nodes[i]);
        }
      }, 150);
    }
  });

  function handleDocumentInput(e) {
    if (!extensionEnabled) return;
    var field = e.target;
    if (!field || !field.tagName) return;
    if (!isInputField(field)) return;

    if (!processedFields.has(field)) {
      attachListener(field);
      handleInput(e);
    }
  }

  function pollFocusedElement() {
    if (!extensionEnabled) return;
    var el = document.activeElement;
    if (!el) return;

    var state = getFieldState(el);
    if (state && state.activeWarning) return;

    if (isInputField(el)) {
      var text = getFieldValue(el);
      var normalizedText = normalizeFieldText(text);

      if (shouldSkipWarning(el, normalizedText)) return;

      if (normalizedText && normalizedText.length >= 2 && normalizedText !== state.lastCheckedText) {
        state.lastCheckedText = normalizedText;
        processField(el, text);
      } else if (!normalizedText) {
        state.lastCheckedText = '';
      }
    }
  }

  function init() {
    scanAndAttach(document.body);

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['contenteditable', 'role', 'type']
    });

    document.addEventListener('input', handleDocumentInput, true);
    setInterval(pollFocusedElement, 3000);
  }

  if (document.body) {
    init();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();