/*
 * Plugin page. The HTML normally arrives complete and in Chinese, so this only
 * translates it, attaches the handlers, and fills in the unrendered template.
 */
import './i18n.js'
import './plugins.js'
import { applyDetailFields, detailFields, detailTitle, installCopyNote } from './detail-view.js'
import { loadPluginDocument, pluginIdFromPath, readPluginDocument } from './plugin-detail.js'

(async function () {
  'use strict';
  var english = window.HRI18N.locale === 'en-US';
  /* Without Functions, /plugins/* serves this template unrendered (public/_redirects);
     the ID then comes from the address and the record from its static shard. */
  var shell = !document.body.dataset.pluginId;
  var requested = document.body.dataset.pluginId || pluginIdFromPath(location.pathname) || new URLSearchParams(location.search).get('plugin');
  var takeEarlyClick = window.HR_TAKE_EARLY_CLICK || function () { return null; };

  function ready() { document.documentElement.classList.remove('detail-pending'); }

  /* The homepage keeps the search in its address. Related plugins lead from one
     detail page to the next, so remember the address for the rest of the visit. */
  function listAddress() {
    var LIST_KEY = 'harness-registry-list';
    var home = new URL('.', document.baseURI);
    var previous;
    try { previous = new URL(document.referrer); } catch (error) { return null; }
    if (previous.origin !== home.origin) return null;
    var fromList = previous.pathname === home.pathname || previous.pathname === home.pathname + 'index.html';
    var address = fromList ? previous.pathname + previous.search : null;
    try {
      if (fromList) sessionStorage.setItem(LIST_KEY, address);
      else if (previous.pathname.indexOf(home.pathname + 'plugins/') === 0) address = sessionStorage.getItem(LIST_KEY);
    } catch (error) {
      /* Storage can be blocked; the link then only works directly from the list. */
    }
    return address;
  }

  function linkBackToList() {
    var link = document.querySelector('.crumb');
    var address = listAddress();
    if (address) link.href = address;
    link.addEventListener('click', function (event) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !window.navigation) return;
      /* Going back keeps the loaded results and the scroll position. */
      var before = navigation.entries()[navigation.currentEntry.index - 1];
      if (!before || before.url !== link.href) return;
      event.preventDefault();
      history.back();
    });
  }

  /* The time is not part of the page: a new time would change every static page (scripts/render-plugin-page.mjs). */
  function showDataAge() {
    fetch('data/version.json', { priority: 'low' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(HR.updateFreshness)
      .catch(function () { /* The page is complete without the label. */ });
  }

  if (shell) document.getElementById('plugin-name').textContent = english ? 'Loading…' : '正在加载…';
  linkBackToList();
  showDataAge();
  var data = null;
  if (requested) {
    try {
      data = shell ? await loadPluginDocument(requested) : readPluginDocument(document, requested);
    } catch (error) {
      console.error(error);
      /* The template's own buttons and links have nothing to act on without the record. */
      var failure = document.createElement('div');
      failure.className = 'prow-empty';
      failure.innerHTML = '<h1 id="plugin-name">' + (english ? 'Unable to load plugin data' : '插件数据加载失败') + '</h1><p class="prow-empty-tip">' +
        (english ? 'Check your connection, then reload the page.' : '请检查网络，然后重新加载。') + '</p>' +
        '<div class="prow-empty-actions"><button class="btn btn-primary" type="button">' + (english ? 'Reload' : '重新加载') + '</button></div>';
      failure.querySelector('button').addEventListener('click', function () { location.reload(); });
      takeEarlyClick();
      document.getElementById('detail-root').replaceChildren(document.querySelector('.crumb'), failure);
      ready();
      return;
    }
  }
  if (!data) {
    if (shell) {
      /* This address answered 200 because no Function ran; keep it out of search results. */
      var robots = document.createElement('meta');
      robots.name = 'robots';
      robots.content = 'noindex';
      document.head.appendChild(robots);
    }
    document.title = english ? 'Plugin not found — DeepSeek Harness Plugin Registry' : '插件不存在 — DeepSeek Harness Plugin Registry';
    var missing = document.createElement('div');
    missing.className = 'prow-empty';
    missing.innerHTML = '<h1>' + (english ? 'Plugin not found' : '没有找到这个插件') + '</h1><p>' +
      (english ? 'The link may be outdated or the plugin is no longer listed.' : '链接可能已经失效，或者该插件已不再收录。') + '</p>';
    document.getElementById('detail-root').replaceChildren(document.querySelector('.crumb'), missing);
    ready();
    return;
  }

  var plugin = data.plugin;
  HR.registry = { categories: data.categories || {}, stats: {}, harness: data.harness };
  HR.PUBLISHED = [plugin];
  HR.PENDING = [];
  HR.PLUGINS = [plugin].concat(data.related || []);
  document.title = detailTitle(plugin, english);
  HR.track(plugin.id, 'view');

  var pressed = takeEarlyClick();
  applyDetailFields(document, detailFields(data, { english: english }));
  HR.settleAvatars(document.getElementById('avatar-slot'));
  ready();

  ['repo-button', 'repo-link'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function () { HR.track(plugin.id, 'outbound'); });
  });
  /* Pending candidates have no verified install command, so their install controls stay hidden. */
  if (HR.pendingReview(plugin)) return;
  document.getElementById('install-btn').addEventListener('click', function () { HR.openInstallFrom(this, plugin); });
  document.getElementById('copy-btn').addEventListener('click', function () {
    var status = document.getElementById('install-copy-status');
    HR.copyText(this, plugin.install).then(function (copied) {
      if (copied) HR.track(plugin.id, 'copy');
      status.textContent = copied
        ? installCopyNote(plugin, { english: english, copied: true })
        : (english ? 'Copy failed. Select the command above and copy it manually.' : '复制失败，请选中上方命令手动复制。');
    });
  });
  if (pressed) pressed.click();
})();
