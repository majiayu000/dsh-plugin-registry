/*
 * Built homepage only. Runs before the page modules arrive: shows what a visitor
 * clicks or types right away and records it in window.HR_EARLY, which
 * page-browse.js reads once its own handlers are bound. Never fetches data.
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var root = document.documentElement;
  var SELECTS = ['source', 'manifest', 'listing', 'language', 'sort'];
  var early = window.HR_EARLY = { choices: {}, reveal: false, more: false, composing: false, install: null, release: release };
  var resultNote = null;
  var started = false;
  var broken = false;

  function stored(name) {
    try { return window[name].getItem('harness-registry-locale'); } catch (error) { return null; /* Storage is optional. */ }
  }

  /* 与 i18n.js 的规则一致：链接里的 lang、本标签页、已保存的选择、浏览器语言。 */
  var language = [new URLSearchParams(location.search).get('lang'), stored('sessionStorage'), stored('localStorage'), navigator.language]
    .find(function (value) { return /^(en|zh)(-|$)/i.test(value || ''); });
  var english = !/^zh/i.test(language || '');

  function byId(id) { return document.getElementById(id); }

  function whenParsed(run) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  }

  /* 列表变淡并写明正在做什么；条件改回默认时恢复原样。 */
  function show() {
    // The last control of the list; before the parser reaches it there is nothing to update.
    var more = byId('load-more');
    if (!more || broken) return;
    var note = byId('list-note');
    var query = byId('q').value.trim();
    var chip = document.querySelector('#chips .chip.on');
    var waiting = Boolean(query || (chip && chip.dataset.cat !== 'all')
      || SELECTS.some(function (id) { return byId(id) && byId(id).selectedIndex > 0; }));
    if (resultNote === null) resultNote = note.textContent;
    byId('list').setAttribute('aria-busy', String(waiting || early.more));
    more.setAttribute('aria-busy', String(early.more));
    var loading = english ? 'Loading…' : '正在加载…';
    note.textContent = !waiting ? resultNote : query ? (english ? 'Searching…' : '正在搜索…') : loading;
    byId('load-more-note').textContent = early.more ? loading : '';
  }

  function selectChip(category) {
    var chips = Array.from(document.querySelectorAll('#chips .chip'));
    if (!chips.some(function (chip) { return chip.dataset.cat === category; })) return;
    chips.forEach(function (chip) {
      var active = chip.dataset.cat === category;
      chip.classList.toggle('on', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function forgetInstall() {
    if (early.install) early.install.removeAttribute('aria-busy');
    early.install = null;
  }

  function onClick(event) {
    var target = event.target.closest('.chip,[data-intent],#load-more,[data-install-plugin]');
    if (!target) return;
    forgetInstall();
    if (target.dataset.installPlugin) {
      // Without the modules there is no dialog; the plugin page has the same steps.
      if (broken) { location.href = target.closest('.prow').querySelector('.prow-name a').href; return; }
      early.install = target;
      target.setAttribute('aria-busy', 'true');
      return;
    }
    if (target.dataset.cat) {
      early.choices.category = target.dataset.cat;
      early.reveal = true;
      selectChip(target.dataset.cat);
    } else if (target.dataset.intent) {
      early.choices.q = byId('q').value = (english && target.dataset.intentEn) || target.dataset.intent;
      early.reveal = true;
    } else {
      early.more = true;
      if (broken) explainFailure(byId('load-more-note'));
    }
    show();
  }

  function onEdit(event) {
    var control = event.target;
    if (control.id !== 'q' && SELECTS.indexOf(control.id) === -1) return;
    // 拼音选字完成（compositionend）前，框里的字母不是搜索词。
    early.composing = control.id === 'q' && event.type !== 'compositionend' && Boolean(event.isComposing);
    if (early.composing) return;
    forgetInstall();
    early.choices[control.id] = control.value.trim();
    show();
  }

  /* 带筛选条件的链接：先把条件显示在控件上，不让人以为看到的已经是结果。 */
  function applyLink() {
    var linked = new URLSearchParams(location.search);
    if (linked.get('q') && !('q' in early.choices)) byId('q').value = linked.get('q');
    if (linked.get('category') && !early.choices.category) selectChip(linked.get('category'));
    SELECTS.forEach(function (id) {
      var select = byId(id), value = linked.get(id);
      if (value && !(id in early.choices) && Array.from(select.options).some(function (option) { return option.value === value; })) select.value = value;
    });
    show();
  }

  /* 图片默认透明，要脚本确认加载成功才显示；预渲染的行没有经过 HR.avatar()。 */
  function showAvatars() {
    document.querySelectorAll('#list [data-prerendered-row] .pavatar').forEach(function (avatar) {
      var image = avatar.querySelector('img');
      if (!image) return;
      function settle() {
        if (image.naturalWidth) avatar.classList.add('has-image');
        else image.remove();
      }
      if (image.complete) settle();
      else { image.addEventListener('load', settle); image.addEventListener('error', settle); }
    });
  }

  function release() {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('input', onEdit, true);
    document.removeEventListener('change', onEdit, true);
    document.removeEventListener('compositionend', onEdit, true);
  }

  /* 仍然记录之后的选择，重试时一起带上。 */
  function failed() {
    broken = true;
    forgetInstall();
    root.dataset.registryHydration = 'failed';
    byId('list').setAttribute('aria-busy', 'false');
    byId('load-more').setAttribute('aria-busy', 'false');
    explainFailure(byId('list-note'));
    if (early.more) explainFailure(byId('load-more-note'));
  }

  function explainFailure(note) {
    note.textContent = note.id === 'load-more-note' ? (english ? 'Loading failed. ' : '加载失败。')
      : (english ? 'Search and filters could not be loaded. ' : '搜索和筛选加载失败。');
    var retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'fb-link';
    retry.textContent = english ? 'Try again' : '重试';
    // A module that failed once cannot be imported again on the same page.
    retry.addEventListener('click', function () {
      var next = new URLSearchParams(location.search);
      Object.keys(early.choices).forEach(function (key) {
        if (early.choices[key] && early.choices[key] !== 'all') next.set(key, early.choices[key]);
        else next.delete(key);
      });
      history.replaceState(history.state, '', location.pathname + (next.size ? '?' + next : '') + location.hash);
      location.reload();
    });
    note.appendChild(retry);
  }

  function preload() {
    script.dataset.preload.split(' ').filter(Boolean).forEach(function (href) {
      var link = document.createElement('link');
      link.rel = 'modulepreload';
      link.href = href;
      document.head.appendChild(link);
    });
  }

  function start() {
    if (started) return;
    started = true;
    var module = document.createElement('script');
    module.type = 'module';
    module.src = script.dataset.module;
    module.onerror = failed;
    document.head.appendChild(module);
  }

  document.addEventListener('click', onClick, true);
  document.addEventListener('input', onEdit, true);
  document.addEventListener('change', onEdit, true);
  document.addEventListener('compositionend', onEdit, true);
  ['pointerdown', 'keydown', 'focusin'].forEach(function (type) {
    document.addEventListener(type, function () { whenParsed(start); }, { once: true, capture: true });
  });
  // Download every module at once, but only run them after the first paint.
  // Hidden tabs do not paint, so the load event is the fallback.
  whenParsed(function () {
    showAvatars();
    applyLink();
    preload();
    requestAnimationFrame(function () { setTimeout(start, 0); });
  });
  addEventListener('load', function () { setTimeout(start, 100); }, { once: true });
})();
