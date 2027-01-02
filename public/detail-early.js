/*
 * Runs before a plugin page is first painted; assets/page-detail.js arrives later.
 * It hides text that is about to be replaced (the Chinese page for an English
 * reader, or the empty template) so that nothing jumps, and it remembers a click
 * on a button that has no handler yet.
 */
(function () {
  'use strict';
  var root = document.documentElement;
  var LOCALE_KEY = 'harness-registry-locale';
  var REVEAL_AFTER_MS = 6000;

  function stored(area) {
    try { return window[area].getItem(LOCALE_KEY); } catch (error) { return ''; }
  }

  /* The same order of preference as assets/i18n.js. */
  var choice = [new URLSearchParams(location.search).get('lang'), stored('sessionStorage'), stored('localStorage')]
    .find(function (value) { return /^(en|zh)(-|$)/i.test(value || ''); }) || navigator.language || '';
  var english = !/^zh/i.test(choice);

  function reveal() { root.classList.remove('detail-pending'); }
  if (english || !root.hasAttribute('data-plugin-prerendered')) {
    root.classList.add('detail-pending');
    setTimeout(reveal, REVEAL_AFTER_MS);
  }

  var button = null;
  var label = '';
  var broken = false;
  function forget() {
    if (button) button.textContent = label;
    button = null;
  }
  function remember(event) {
    var target = event.target.closest('#install-btn, #copy-btn');
    if (!target || target === button) return;
    forget();
    button = target;
    label = target.textContent;
    showState();
  }
  function showState() {
    if (!button) return;
    if (broken) button.textContent = english ? 'Reload to retry' : '请刷新重试';
    else button.textContent = english ? 'Loading…' : '加载中…';
  }
  function failed(event) {
    if (!event.target || event.target.tagName !== 'SCRIPT') return;
    /* Hosts and browser extensions add scripts of their own, which the CSP may block; the page works without them. */
    if (event.target.src.indexOf(new URL('assets/', document.baseURI).href) !== 0) return;
    broken = true;
    reveal();
    showState();
  }
  document.addEventListener('click', remember);
  addEventListener('error', failed, true);

  document.addEventListener('DOMContentLoaded', function () {
    /* A bare fragment would resolve against <base>, which is the homepage. */
    document.querySelector('.skip-link').href = location.pathname + location.search + '#main-content';
  });

  /* Called once by assets/page-detail.js when its handlers are attached; returns the button to press. */
  window.HR_TAKE_EARLY_CLICK = function () {
    var pressed = button;
    forget();
    document.removeEventListener('click', remember);
    removeEventListener('error', failed, true);
    return pressed;
  };
})();
