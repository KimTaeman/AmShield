(function () {
  'use strict';

  if (window.__AmShieldOverlay) return;

  var WARNING_DATA = {
    'real name': {
      risk: 'Your real name is in this message. On its own it seems fine, but combined with anything else you share — your school, your age, where you live — it gives strangers enough to find out who you actually are.',
      consequences: [
        '🧩 Name + school + age together is enough for someone to track you down',
        '🔍 People can search your name and find your other accounts',
        '📸 Screenshots last forever even after you delete the message',
        '💡 Try using a nickname in online chats instead'
      ]
    },
    'phone number': {
      risk: 'There\'s a phone number in this message. A number is more than just a way to call someone. It can be used to look up a name, find where someone lives, and track down their social media.',
      consequences: [
        '📲 Expect spam calls, scam texts, or worse',
        '🔍 Anyone can reverse-search a number and find out a lot',
        '👤 If it\'s not your number, that person never agreed to have it shared',
        '🤝 Always ask before giving out someone else\'s contact'
      ]
    },
    'email address': {
      risk: 'Your email is in this message. It\'s basically a key that unlocks a lot of other things. Once someone has it, they can reach you, try to get into your accounts, or send you stuff you didn\'t ask for.',
      consequences: [
        '📧 Strangers can use it to spam you or try to trick you',
        '🔓 Email access can unlock almost every other account you own',
        '🎭 Scammers use email addresses to impersonate people',
        '💡 Use a separate email for online sign-ups, keep your real one private'
      ]
    },
    'age': {
      risk: 'Your age is in this message. On its own it might seem harmless. But people online sometimes use this to figure out if you\'re a minor and target you differently.',
      consequences: [
        '🎯 Combined with your name and location, your age helps strangers profile you',
        '⚠️ Some people specifically look for younger users to take advantage of',
        '🧩 The more details you share, the easier it is to piece together who you are',
        '💡 You don\'t have to share your age with people you don\'t know in real life'
      ]
    },
    'home address': {
      risk: 'Your address is in this message. Once you hit send, you lose control of where it goes. Messages get forwarded. Screenshots get shared. You won\'t know.',
      consequences: [
        '🏠 Someone could show up at your home or school',
        '🗺️ Even just your neighborhood tells people where to find you',
        '📸 Deleted messages don\'t delete the screenshots people already took',
        '💡 Try sharing a nearby mall or landmark instead'
      ]
    },
    'school name': {
      risk: 'Your school name is in this message. Knowing where you go and what time you get out is enough for someone to find you in real life. That combination is more dangerous than it sounds.',
      consequences: [
        '📅 "I finish at 3:30 near X school" tells a stranger exactly when and where to find you',
        '🚌 People who want to approach you plan around information like this',
        '👨‍👩‍👧 Only share this kind of detail with people you actually know offline',
        '🔄 Try not to put your location and your schedule in the same message'
      ]
    },
    'family member name': {
      risk: 'A family member\'s name is in this message. People online can use this to learn more about your family, find their accounts, or even use it to sound more convincing when they contact you.',
      consequences: [
        '🔍 Names can be searched to find social media profiles and contact info',
        '🎭 Scammers sometimes mention family names to seem like they know you',
        '👨‍👩‍👧 Your family didn\'t agree to have their name shared here',
        '💡 Keep family details out of conversations with people you only know online'
      ]
    },
    'personal information': {
      risk: 'This message contains something that could identify you. Once it\'s sent, you can\'t take it back. Even if you trust the person you\'re sending to, you can\'t control what they do with it.',
      consequences: [
        '📸 Messages can be screenshotted and shared without you knowing',
        '🔄 Information shared online tends to spread further than expected',
        '🧩 Small details add up over time to reveal more than you intended',
        '💡 When in doubt, leave it out'
      ]
    }
  };

  var FALLBACK_FACTS = [
    'Once you share personal info online, you cannot take it back. It can be copied, saved, or shared by anyone who sees it.',
    'Your home address tells strangers exactly where you live. Never share it in chats, games, or public posts.',
    'A phone number can be used to track your location, call you, or pretend to be you. Keep it private.',
    'Your full name combined with your school and age can be enough for someone to find out a lot about you.',
    'Strong privacy habits you build now will protect you for the rest of your life online.'
  ];

  var factIndex = 0;

  function getNextFact() {
    var fact = FALLBACK_FACTS[factIndex % FALLBACK_FACTS.length];
    factIndex++;
    return fact;
  }

  function getWarningData(detectedType) {
    return WARNING_DATA[detectedType] || WARNING_DATA['personal information'];
  }

  var SHIELD_SVG = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none">' +
    '<path d="M12 2L3 7v5c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z" fill="#4A5568" stroke="#2D3748" stroke-width="1.5"/>' +
    '<path d="M9 12l2 2 4-4" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  var BULB_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none">' +
    '<path d="M8 1.5a4.5 4.5 0 013.18 7.68c-.4.4-.68.93-.68 1.49V11a1 1 0 01-1 1H6.5a1 1 0 01-1-1v-.33c0-.56-.28-1.09-.68-1.49A4.5 4.5 0 018 1.5z" stroke="currentColor" stroke-width="1.1"/>' +
    '<path d="M6.5 13.5h3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>' +
    '</svg>';

  var TRASH_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none">' +
    '<path d="M2 4h12M5.33 4V2.67a1.33 1.33 0 011.34-1.34h2.66a1.33 1.33 0 011.34 1.34V4m2 0v9.33a1.33 1.33 0 01-1.34 1.34H4.67a1.33 1.33 0 01-1.34-1.34V4h9.34z" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  var CHECK_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none">' +
    '<path d="M3 8l3.5 3.5L13 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  var CLOSE_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none">' +
    '<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '</svg>';

  var LOCK_SVG = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none">' +
    '<rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.2"/>' +
    '<path d="M5.5 7V5a2.5 2.5 0 015 0v2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
    '</svg>';

  var host = document.createElement('div');
  host.id = 'AmShield-overlay-host';
  host.style.cssText = [
    'all: initial',
    'position: fixed',
    'z-index: 2147483647',
    'bottom: 20px',
    'right: 20px',
    'display: block',
    'width: auto',
    'height: auto',
    'pointer-events: none'
  ].join(' !important;') + ' !important;';

  var shadow = host.attachShadow({ mode: 'open' });

  var style = document.createElement('style');
  style.textContent = [
    '* { box-sizing: border-box; margin: 0; padding: 0; }',

    '.pb-overlay {',
    '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
    '  position: relative;',
    '  width: 340px;',
    '  max-width: 90vw;',
    '  background: #ffffff;',
    '  border: 1px solid #E2E8F0;',
    '  border-radius: 12px;',
    '  overflow: hidden;',
    '  color: #2D3748;',
    '  box-shadow: 0 8px 30px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.06);',
    '  pointer-events: auto;',
    '  transform: translateY(20px);',
    '  opacity: 0;',
    '  transition: transform 0.25s ease-out, opacity 0.25s ease-out;',
    '  display: none;',
    '}',

    '.pb-overlay.pb-visible { transform: translateY(0); opacity: 1; display: block; }',
    '.pb-overlay.pb-animating-in { display: block; }',
    '.pb-overlay.pb-hiding { transform: translateY(20px); opacity: 0; display: block; }',

    '.pb-main { padding: 16px 16px 14px; }',

    '.pb-header {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 10px;',
    '  margin-bottom: 10px;',
    '}',

    '.pb-shield { flex-shrink: 0; line-height: 0; }',

    '.pb-title {',
    '  font-size: 14px;',
    '  font-weight: 600;',
    '  color: #1A202C;',
    '  letter-spacing: -0.2px;',
    '}',

    '.pb-detected-label {',
    '  font-size: 12px;',
    '  font-weight: 600;',
    '  color: #718096;',
    '  margin-bottom: 8px;',
    '}',

    '.pb-detected-type { font-weight: 700; color: #C53030; }',

    '.pb-risk-text {',
    '  font-size: 13px;',
    '  line-height: 1.55;',
    '  color: #2D3748;',
    '  margin-bottom: 12px;',
    '  padding: 10px 12px;',
    '  background: #FFF5F5;',
    '  border-left: 3px solid #FC8181;',
    '  border-radius: 0 6px 6px 0;',
    '}',

    '.pb-consequences { margin-bottom: 14px; }',

    '.pb-consequences-label {',
    '  font-size: 10px;',
    '  font-weight: 700;',
    '  text-transform: uppercase;',
    '  letter-spacing: 0.5px;',
    '  color: #A0AEC0;',
    '  margin-bottom: 6px;',
    '}',

    '.pb-consequences-list {',
    '  list-style: none;',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 5px;',
    '}',

    '.pb-consequences-list li { font-size: 12px; line-height: 1.45; color: #4A5568; }',

    '.pb-buttons { display: flex; gap: 7px; }',

    '.pb-btn {',
    '  flex: 1;',
    '  border: 1px solid #E2E8F0;',
    '  border-radius: 7px;',
    '  padding: 7px 10px;',
    '  font-size: 12px;',
    '  font-weight: 500;',
    '  cursor: pointer;',
    '  transition: background 0.15s, border-color 0.15s;',
    '  font-family: inherit;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  gap: 5px;',
    '  white-space: nowrap;',
    '  background: #fff;',
    '  color: #4A5568;',
    '}',

    '.pb-btn:hover { background: #F7FAFC; border-color: #CBD5E0; }',

    '.pb-btn-remove { background: #FFF5F5; border-color: #FEB2B2; color: #C53030; }',
    '.pb-btn-remove:hover { background: #FED7D7; }',

    '.pb-btn-allow { background: #F0FFF4; border-color: #9AE6B4; color: #276749; }',
    '.pb-btn-allow:hover { background: #C6F6D5; }',

    '.pb-detected-tags { display: flex; flex-wrap: wrap; gap: 4px; }',

    '.pb-tag {',
    '  display: inline-block;',
    '  padding: 2px 8px;',
    '  font-size: 11px;',
    '  font-weight: 600;',
    '  border-radius: 10px;',
    '  background: #FED7D7;',
    '  color: #C53030;',
    '}',

    '.pb-footer {',
    '  padding: 7px 16px;',
    '  border-top: 1px solid #EDF2F7;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  gap: 4px;',
    '  font-size: 10px;',
    '  color: #A0AEC0;',
    '}'
  ].join('\n');

  var overlay = document.createElement('div');
  overlay.className = 'pb-overlay';
  overlay.innerHTML =
    '<div class="pb-main">' +
      '<div class="pb-header">' +
        '<span class="pb-shield">' + SHIELD_SVG + '</span>' +
        '<span class="pb-title">Hold on \u2014 before you send this</span>' +
      '</div>' +
      '<div class="pb-detected-label">Your <span class="pb-detected-type">personal information</span> is in this message</div>' +
      '<div class="pb-detected-tags" style="display:none;margin-bottom:8px;"></div>' +
      '<div class="pb-risk-text pb-risk-content"></div>' +
      '<div class="pb-consequences">' +
        '<div class="pb-consequences-label">What could happen</div>' +
        '<ul class="pb-consequences-list pb-consequences-content"></ul>' +
      '</div>' +
      '<div class="pb-buttons">' +
        '<button class="pb-btn pb-btn-remove">' + TRASH_SVG + ' Remove it</button>' +
        '<button class="pb-btn pb-btn-allow">' + CHECK_SVG + ' Send anyway</button>' +
        '<button class="pb-btn pb-btn-close">' + CLOSE_SVG + ' Dismiss</button>' +
      '</div>' +
    '</div>' +
    '<div class="pb-footer">' + LOCK_SVG + ' All checks run locally \u2014 nothing is sent anywhere</div>';

  shadow.appendChild(style);
  shadow.appendChild(overlay);

  function ensureHostInDOM() {
    if (!host.parentNode && document.body) {
      document.body.appendChild(host);
    }
  }

  if (document.body) {
    ensureHostInDOM();
  } else {
    document.addEventListener('DOMContentLoaded', ensureHostInDOM);
  }

  var currentSession = null;
  var hideTimeout = null;

  function show(detectedType, callbacks) {
    if (hideTimeout) { clearTimeout(hideTimeout); hideTimeout = null; }

    currentSession = { callbacks: callbacks };

    var types = detectedType.split(', ');
    var primaryType = types[0];

    var typeEl = shadow.querySelector('.pb-detected-type');
    if (typeEl) typeEl.textContent = primaryType;

    var tagsEl = shadow.querySelector('.pb-detected-tags');
    if (tagsEl) {
      if (types.length > 1) {
        tagsEl.innerHTML = '';
        for (var t = 0; t < types.length; t++) {
          var tag = document.createElement('span');
          tag.className = 'pb-tag';
          tag.textContent = types[t];
          tagsEl.appendChild(tag);
        }
        tagsEl.style.display = 'flex';
      } else {
        tagsEl.style.display = 'none';
      }
    }

    var data = getWarningData(primaryType);

    var riskEl = shadow.querySelector('.pb-risk-content');
    if (riskEl) riskEl.textContent = data.risk;

    var listEl = shadow.querySelector('.pb-consequences-content');
    if (listEl) {
      listEl.innerHTML = '';
      if (types.length > 1) {
        var shown = 0;
        for (var ti = 0; ti < types.length && shown < 4; ti++) {
          var typeData = getWarningData(types[ti]);
          var limit = Math.min(2, 4 - shown);
          for (var ci = 0; ci < limit && ci < typeData.consequences.length; ci++) {
            var li = document.createElement('li');
            li.textContent = typeData.consequences[ci];
            listEl.appendChild(li);
            shown++;
          }
        }
      } else {
        for (var i = 0; i < data.consequences.length; i++) {
          var li = document.createElement('li');
          li.textContent = data.consequences[i];
          listEl.appendChild(li);
        }
      }
    }

    ensureHostInDOM();

    overlay.classList.remove('pb-hiding', 'pb-visible');
    overlay.classList.add('pb-animating-in');

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        overlay.classList.remove('pb-animating-in');
        overlay.classList.add('pb-visible');
      });
    });
  }

  function hide() {
    overlay.classList.remove('pb-visible');
    overlay.classList.add('pb-hiding');
    hideTimeout = setTimeout(function () {
      overlay.classList.remove('pb-hiding');
      overlay.classList.remove('pb-animating-in');
      currentSession = null;
    }, 250);
  }

  function runCurrentCallback(callbackName) {
    var session = currentSession;
    if (!session || !session.callbacks) return;
    if (session.callbacks[callbackName]) {
      session.callbacks[callbackName]();
    }
  }

  shadow.querySelector('.pb-btn-remove').addEventListener('click', function (e) {
    e.preventDefault(); e.stopPropagation();
    runCurrentCallback('onRemove');
    hide();
  });

  shadow.querySelector('.pb-btn-allow').addEventListener('click', function (e) {
    e.preventDefault(); e.stopPropagation();
    runCurrentCallback('onAllow');
    hide();
  });

  shadow.querySelector('.pb-btn-close').addEventListener('click', function (e) {
    e.preventDefault(); e.stopPropagation();
    runCurrentCallback('onClose');
    hide();
  });

  window.__AmShieldOverlay = { show: show, hide: hide };
})();
