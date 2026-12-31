/* Harness Registry — real registry loader and shared render helpers */
import { copyWithFeedback } from './clipboard.js'
import { hasDshCandidateContext } from './candidate-relevance.js'
import { openInstallDialog } from './install-dialog.js'
import { loadPluginDocument } from './plugin-detail.js'
import { computeRankingScore } from './registry-ranking.js'
import { trackPluginEvent } from './track.js'
import { loadBrowseDocument, fromBrowseDocument } from './browse-snapshot.js'
import {
  authorDescription, categoryName, escapeHtml, manifestShapeValidated, pendingReview, pluginRowMarkup
} from './plugin-markup.js'
import { pluginRoute } from './plugin-route.js'

(function () {
  'use strict';

  function isEnglish() {
    return Boolean(window.HRI18N && window.HRI18N.locale === 'en-US');
  }

  function harnessVersion() {
    return HR.registry.harness && HR.registry.harness.version || '';
  }

  /* Show each avatar once it has loaded and drop it when it fails. Works for images that finished before this ran. */
  function settleAvatars(root) {
    root.querySelectorAll('.pavatar img').forEach(function (image) {
      function settle() {
        if (image.naturalWidth) image.parentElement.classList.add('has-image');
        else image.remove();
      }
      if (image.complete) { settle(); return; }
      image.addEventListener('load', settle);
      image.addEventListener('error', settle);
    });
  }

  function openDialog(plugin) {
    openInstallDialog(plugin, { english: isEnglish(), harnessVersion: harnessVersion() });
  }

  /* Open the install dialog for a button, loading the plugin's record first when the
     compact snapshot left out its command. The button keeps its focus: a disabled one would
     lose it, and closing the dialog could not bring the visitor back to this row. */
  async function openInstallFrom(button, plugin) {
    if (button.getAttribute('aria-disabled') === 'true') return;
    var english = isEnglish();
    var label = button.textContent;
    if (!plugin.install || !plugin.url) {
      button.setAttribute('aria-disabled', 'true');
      button.textContent = english ? 'Loading…' : '加载中…';
      try {
        plugin = await loadPluginDetail(plugin.id);
        button.textContent = label;
      } catch (error) {
        console.error(error);
        button.textContent = english ? 'Load failed, retry' : '加载失败，重试';
        return;
      } finally {
        button.removeAttribute('aria-disabled');
      }
    }
    /* Safari does not focus a clicked button. */
    button.focus();
    openDialog(plugin);
  }

  async function loadPluginDetail(pluginId) {
    var detailDocument = await loadPluginDocument(pluginId);
    if (!detailDocument) throw new Error('Plugin detail not found: ' + pluginId);
    if (detailDocument.harness) HR.registry.harness = detailDocument.harness;
    return detailDocument.plugin;
  }

  function row(plugin, index) {
    var holder = document.createElement('template');
    holder.innerHTML = pluginRowMarkup(plugin, index, {
      english: isEnglish(), categories: HR.registry.categories, harnessVersion: harnessVersion()
    });
    var element = document.importNode(holder.content.firstElementChild, true);
    settleAvatars(element);
    var button = element.querySelector('[data-install-plugin]');
    if (button) button.addEventListener('click', function (event) {
      event.stopPropagation();
      openInstallFrom(button, plugin);
    });
    var repository = element.querySelector('.btn-repository');
    if (repository) repository.addEventListener('click', function () { trackPluginEvent(plugin.id, 'outbound'); });
    return element;
  }

  /* Explanations (.term) open on hover and focus. Safari does not focus a tapped or clicked
     button, so do it here; a click elsewhere or Escape closes the explanation. */
  function openTerm() {
    return document.activeElement && document.activeElement.closest('.term');
  }

  function placeExplanation(event) {
    var term = event.target.closest('.term');
    var tip = term && term.querySelector('.term-tip');
    if (!tip) return;
    var header = document.querySelector('.topbar');
    term.classList.remove('dismissed');
    tip.classList.remove('below');
    tip.style.marginLeft = '';
    var box = tip.getBoundingClientRect();
    tip.classList.toggle('below', box.top < (header ? header.getBoundingClientRect().bottom : 0));
    tip.style.marginLeft = Math.max(12 - box.left, Math.min(0, document.documentElement.clientWidth - 12 - box.right)) + 'px';
  }

  document.addEventListener('pointerover', placeExplanation);
  document.addEventListener('focusin', placeExplanation);
  document.addEventListener('click', function (event) {
    var term = event.target.closest('.term');
    if (term) term.focus();
    else if (openTerm()) openTerm().blur();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (openTerm()) openTerm().blur();
    /* The pointer may still rest on it. */
    document.querySelectorAll('.term:hover').forEach(function (term) { term.classList.add('dismissed'); });
  });

  function normalizePendingPlugin(entry) {
    var parts = String(entry.id || '').split('/');
    var owner = entry.owner || parts.shift() || '';
    var name = entry.name || parts.join('/') || entry.id;
    return {
      id: entry.id,
      name: name,
      owner: owner,
      url: entry.url,
      description: entry.description || { zh: '', en: '' },
      category: entry.category || '',
      stars: Number(entry.stars) || 0,
      forks: entry.forks == null ? null : Number(entry.forks) || 0,
      language: entry.language || '',
      pushedAt: entry.pushedAt || null,
      addedAt: null,
      source: 'discovered',
      trustLevel: 'pending_review',
      verification: { manifest: 'not_validated', patch: 'not_checked', installation: 'not_tested' },
      topics: entry.topics || ['dsh-plugin'],
      icon: entry.icon || (owner ? 'https://github.com/' + encodeURIComponent(owner) + '.png?size=96' : '')
    };
  }

  function updateFreshness(registry) {
    var nodes = document.querySelectorAll('[data-freshness]');
    if (!nodes.length || !registry || !registry.generatedAt) return;
    var generated = Date.parse(registry.generatedAt);
    if (Number.isNaN(generated)) return;
    var hours = Math.max(0, (Date.now() - generated) / 36e5);
    var english = isEnglish();
    var text;
    if (hours < 1) text = english ? 'Data updated just now' : '数据刚刚更新';
    else if (hours < 24) text = english ? 'Data updated ' + Math.floor(hours) + 'h ago' : '数据更新于 ' + Math.floor(hours) + ' 小时前';
    else text = english ? 'Data updated ' + Math.floor(hours / 24) + 'd ago' : '数据更新于 ' + Math.floor(hours / 24) + ' 天前';
    nodes.forEach(function (el) {
      el.textContent = text;
      el.hidden = false;
      el.classList.toggle('stale', hours >= 24);
      el.title = (english ? 'Snapshot generated at ' : '快照生成时间：') + registry.generatedAt;
    });
  }

  var SNAPSHOT_CACHE = 'harness-registry-snapshot-v1';

  function snapshotUrl(path) {
    return new URL(path, document.baseURI).href;
  }

  async function currentSnapshotVersion() {
    try {
      var response = await fetch('data/version.json', { cache: 'no-cache' });
      if (!response.ok) return null;
      return ((await response.json()) || {}).generatedAt || null;
    } catch (_) {
      return null;
    }
  }

  async function readCachedSnapshot() {
    if (!('caches' in window)) return null;
    try {
      var cache = await caches.open(SNAPSHOT_CACHE);
      var versionResponse = await cache.match(snapshotUrl('data/version.json'));
      var pluginsResponse = await cache.match(snapshotUrl('data/plugins.json'));
      if (!versionResponse || !pluginsResponse) return null;
      return {
        version: ((await versionResponse.json()) || {}).generatedAt || '',
        registry: await pluginsResponse.json(),
        audit: { pendingReview: [] },
      };
    } catch (_) {
      return null;
    }
  }

  async function cacheSnapshot(versionText, registryText) {
    if (!('caches' in window)) return;
    try {
      var cache = await caches.open(SNAPSHOT_CACHE);
      await Promise.all([
        ['data/version.json', versionText],
        ['data/plugins.json', registryText],
      ].map(async function (entry) {
        await cache.put(snapshotUrl(entry[0]), new Response(entry[1], { headers: { 'content-type': 'application/json' } }));
      }));
    } catch (error) {
      document.documentElement.dataset.registryCache = error?.name || 'unavailable';
    }
  }

  function applyRegistry(registry, audit) {
    if (!Array.isArray(registry.plugins)) throw new Error('Invalid registry document');
    var publishedIds = new Set(registry.plugins.map(function (plugin) { return plugin.id.toLowerCase(); }));
    var candidates = Array.isArray(audit.pendingReview)
      ? audit.pendingReview.filter(function (entry) {
          return entry && entry.id && entry.url && !publishedIds.has(entry.id.toLowerCase()) && hasDshCandidateContext(entry);
        }).map(normalizePendingPlugin)
      : [];
    HR.registry = registry;
    HR.PUBLISHED = registry.plugins;
    HR.PENDING = candidates;
    HR.PLUGINS = registry.plugins;
    updateFreshness(registry);
    return registry;
  }

  function applyPendingAudit(audit) {
    var publishedIds = new Set(HR.PUBLISHED.map(function (plugin) { return plugin.id.toLowerCase(); }));
    HR.PENDING = Array.isArray(audit && audit.pendingReview)
      ? audit.pendingReview.filter(function (entry) {
          return entry && entry.id && entry.url && !publishedIds.has(entry.id.toLowerCase()) && hasDshCandidateContext(entry);
        }).map(normalizePendingPlugin)
      : [];
    return HR.PENDING;
  }

  async function loadPendingCandidates() {
    var response = await fetch('data/registry-audit.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Registry audit HTTP ' + response.status);
    return applyPendingAudit(await response.json());
  }

  async function loadRegistry(options) {
    options = options || {};
    var browseUrl = options.url || (document.documentElement.dataset && document.documentElement.dataset.registrySrc) || '';
    if (browseUrl) {
      var browse = await loadBrowseDocument(new URL(browseUrl, document.baseURI));
      return applyRegistry(fromBrowseDocument(browse), { pendingReview: [] });
    }
    var version = await currentSnapshotVersion();
    if (version) {
      var cached = await readCachedSnapshot();
      if (cached && cached.version === version) {
        return applyRegistry(cached.registry, cached.audit || { pendingReview: [] });
      }
    }
    var response = await fetch('data/plugins.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Registry HTTP ' + response.status);
    var registryText = await response.text();
    if (version) {
      cacheSnapshot(JSON.stringify({ schemaVersion: 1, generatedAt: version }), registryText);
    }
    return applyRegistry(JSON.parse(registryText), { pendingReview: [] });
  }

  var HR = window.HR = {
    PLUGINS: [],
    PUBLISHED: [],
    PENDING: [],
    registry: { categories: {}, stats: {} },
    description: function (plugin) { return authorDescription(plugin, isEnglish()); },
    categoryName: function (key) { return categoryName(HR.registry.categories, key, isEnglish()); },
    copyText: function (button, text) { return copyWithFeedback(button, text, isEnglish()); },
    compareByRanking: function (a, b) { return computeRankingScore(b).score - computeRankingScore(a).score; },
    openInstallDialog: openDialog,
    openInstallFrom: openInstallFrom,
    settleAvatars: settleAvatars,
    manifestShapeValidated: manifestShapeValidated,
    pendingReview: pendingReview,
    track: trackPluginEvent,
    detailHref: pluginRoute,
    row: row,
    escapeHtml: escapeHtml,
    loadRegistry: loadRegistry,
    loadPending: loadPendingCandidates,
    loadPluginDetail: loadPluginDetail,
    updateFreshness: updateFreshness,
    ready: null
  };
  function startRegistryLoad(options) {
    if (HR.ready) return HR.ready;
    HR.ready = loadRegistry(options).catch(function (error) {
      HR.ready = null;
      console.error(error);
      document.documentElement.classList.add('registry-error');
      throw error;
    });
    return HR.ready;
  }
  HR.startRegistryLoad = startRegistryLoad;
  settleAvatars(document);
  /* The homepage sets HR_DEFER_REGISTRY before it imports this module. The detail page imports it
     statically, where a page script cannot run first, so its <html> carries the mark instead. */
  if (window.HR_DEFER_REGISTRY || document.documentElement.dataset.registry === 'deferred') HR.ready = null;
  else startRegistryLoad();
})();
