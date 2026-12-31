// Static imports let the browser fetch the modules side by side; they still run
// in this order. The built page gets its preload list from the same imports.
import './i18n.js';
import './plugins.js';
import { rememberPosition, restoreScroll, savedPosition } from './browse-position.js';
import { createResultList, resultCount } from './browse-results.js';
import { loadBrowseView } from './browse-snapshot.js';
import { partitionListing, totalRepositoryStars } from './listing-quality.js';
import { orderPlugins } from './plugin-order.js';
import { createPluginSearchIndex, searchContext, searchPlugins } from './registry-search.js';
import { listenToSearchInput } from './search-input.js';

(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  // browse-loader.js kept what the visitor did before this module was ready.
  // From here on the handlers below see every event themselves.
  var early = window.HR_EARLY || { choices: {}, reveal: false, more: false, composing: false, install: null, release: function () {} };
  early.release();
  // 回到这一页后又点了别的，就按新的选择来，不再还原位置。
  var saved = Object.keys(early.choices).length || early.more ? null : savedPosition();

  /* 顺序：脚本就绪前的操作、链接参数、控件现有的值（浏览器后退时会还原）。 */
  function initial(key, fallback) {
    var control = document.getElementById(key);
    // 拼音还没选字时，框里的字母不是搜索词。
    var typed = control && !(key === 'q' && early.composing) && control.value.trim();
    return early.choices[key] ?? (params.get(key) || typed || fallback);
  }

  var state = {
    q: initial('q', ''), cat: initial('category', 'all'), source: initial('source', 'all'),
    manifest: initial('manifest', 'all'), language: initial('language', 'all'), listing: initial('listing', 'standard'),
    sort: initial('sort', 'relevance'), limit: saved ? saved.limit : 60
  };
  var list = document.getElementById('list');
  var note = document.getElementById('list-note');
  var clearBtn = document.getElementById('clear-filters');
  var moreBtn = document.getElementById('load-more');
  var results = createResultList(list, function (plugin, index) { return HR.row(plugin, index); }, function () { return window.HRI18N.locale === 'en-US'; });
  // 一次浏览里按同一时刻算分：数万条的推荐分只算一次，翻页时顺序也不会变。
  var rankedAt = Date.now();
  var upToDate = false;
  var publishedIndex = [], pendingIndex = [], hydrated = false;
  var pendingLoad = null, pendingReady = false, refreshVersion = 0, facetsKey = null;
  var views = new Map(), waitTimer = null, waitExplained = false;
  var listing = { standard: [], lowSignal: [], reasons: new Map() };

  function isLowSignal(plugin) { return listing.reasons.has(String(plugin.id || '').toLowerCase()); }

  function listingPool() {
    if (state.listing === 'low_signal') return listing.lowSignal;
    var published = state.listing === 'all' ? HR.PUBLISHED : listing.standard;
    // Candidate language/category options must exist before filtering the audit view.
    return state.manifest === 'not_validated' ? published.concat(HR.PENDING) : published;
  }

  function searchableText(plugin) { return searchContext(plugin, HR.registry.categories); }

  function setText(id, value) {
    var element = document.getElementById(id);
    if (element) element.textContent = Number(value || 0).toLocaleString();
  }

  // 顶栏统计只描述默认列表，并写明隐藏了多少低信号条目。
  function renderSummary() {
    var plugins = listing.standard;
    var authors = new Set(plugins.map(function (plugin) { return plugin.owner; }));
    setText('st-count', plugins.length);
    setText('st-stars', totalRepositoryStars(plugins));
    setText('st-author', authors.size);
    setText('st-auto', plugins.filter(HR.manifestShapeValidated).length);
    var caption = document.getElementById('st-scope');
    if (caption) {
      var total = HR.PUBLISHED.length.toLocaleString(), hidden = listing.lowSignal.length.toLocaleString();
      caption.textContent = window.HRI18N.locale === 'en-US'
        ? 'Default list: ' + total + ' installable entries, ' + hidden + ' low-signal entries hidden'
        : '默认列表：共 ' + total + ' 个可安装条目，隐藏 ' + hidden + ' 个低信号条目';
    }
  }

  function syncCategorySelection() {
    document.querySelectorAll('#chips .chip').forEach(function (chip) {
      var active = chip.dataset.cat === state.cat;
      chip.classList.toggle('on', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function populateFacets() {
    var pool = listingPool();
    var chips = document.getElementById('chips');
    chips.innerHTML = '';
    var all = document.createElement('button');
    all.className = 'chip'; all.type = 'button'; all.dataset.cat = 'all';
    all.innerHTML = (window.HRI18N.locale === 'en-US' ? 'All ' : '全部 ') + '<span class="chip-count">' + pool.length.toLocaleString() + '</span>';
    chips.appendChild(all);
    Object.keys(HR.registry.categories || {}).forEach(function (key) {
      var chip = document.createElement('button');
      chip.className = 'chip'; chip.type = 'button'; chip.dataset.cat = key;
      var count = pool.filter(function (plugin) { return plugin.category === key; }).length;
      chip.innerHTML = HR.escapeHtml(HR.categoryName(key)) + ' <span class="chip-count">' + count.toLocaleString() + '</span>';
      chips.appendChild(chip);
    });
    if (state.cat !== 'all' && !HR.registry.categories[state.cat]) state.cat = 'all';
    syncCategorySelection();

    var languageSelect = document.getElementById('language');
    var languageCounts = pool.reduce(function (counts, plugin) {
      if (plugin.language) counts[plugin.language] = (counts[plugin.language] || 0) + 1;
      return counts;
    }, {});
    languageSelect.innerHTML = '<option value="all">' + (window.HRI18N.locale === 'en-US' ? 'All languages' : '全部语言') + '</option>';
    Object.keys(languageCounts).sort(function (a, b) { return languageCounts[b] - languageCounts[a] || a.localeCompare(b); }).forEach(function (language) {
      var option = document.createElement('option');
      option.value = language; option.textContent = language + ' (' + languageCounts[language].toLocaleString() + ')';
      languageSelect.appendChild(option);
    });
    languageSelect.disabled = !Object.keys(languageCounts).length;
    if (state.language !== 'all' && !languageCounts[state.language]) state.language = 'all';
    ['source', 'manifest', 'listing', 'language', 'sort'].forEach(function (id) {
      var select = document.getElementById(id);
      if ([...select.options].some(function (option) { return option.value === state[id]; })) select.value = state[id];
      else state[id] = id === 'sort' ? 'relevance' : id === 'listing' ? 'standard' : 'all';
    });
  }

  async function hydrate(includePending) {
    await HR.startRegistryLoad();
    if (!hydrated && 'caches' in window) {
      try {
        var snapshotCache = await caches.open('harness-registry-snapshot-v1');
        await snapshotCache.delete(new URL('data/registry-audit.json', document.baseURI).href);
      } catch (error) {
        // Legacy audit cleanup is optional. Pending candidates use a fresh fetch.
        document.documentElement.dataset.registryCache = error?.name || 'unavailable';
      }
    }
    if (!hydrated) {
      publishedIndex = createPluginSearchIndex(HR.PUBLISHED, searchableText);
      listing = partitionListing(HR.PUBLISHED);
      renderSummary(); hydrated = true;
    }
    if (includePending && state.manifest === 'not_validated') {
      // Share one audit request across keystrokes. A rejected load must be retryable.
      if (!pendingLoad) {
        pendingLoad = HR.loadPending().then(function (plugins) {
          pendingIndex = createPluginSearchIndex(plugins, searchableText);
          pendingReady = true;
        }).catch(function (error) {
          pendingLoad = null;
          throw error;
        });
      }
      await pendingLoad;
    }
  }

  function bundleTerm(english) {
    var tip = english ? 'The install manifest declared in the plugin’s package.json via dsh.bundle.patch.' : '插件通过其 package.json 的 dsh.bundle.patch 字段声明安装清单。';
    return '<span class="term" tabindex="0">dsh.bundle<i class="term-q">?</i><span class="term-tip" role="tooltip">' + tip + '</span></span>';
  }

  function syncUrl() {
    var next = new URLSearchParams();
    if (state.q) next.set('q', state.q);
    if (state.cat !== 'all') next.set('category', state.cat);
    if (state.source !== 'all') next.set('source', state.source);
    if (state.manifest !== 'all') next.set('manifest', state.manifest);
    if (state.language !== 'all') next.set('language', state.language);
    if (state.listing !== 'standard') next.set('listing', state.listing);
    if (state.sort !== 'relevance') next.set('sort', state.sort);
    if (params.has('lang')) next.set('lang', params.get('lang'));
    history.replaceState(history.state, '', location.pathname + (next.size ? '?' + next.toString() : '') + location.hash);
  }

  function filtered() {
    return state.cat !== 'all' || state.source !== 'all' || state.manifest !== 'all' || state.language !== 'all' || state.listing === 'low_signal';
  }

  function order(plugins) {
    return state.sort === 'relevance' && state.q ? plugins : orderPlugins(plugins, state.sort, { now: rankedAt });
  }

  function apply() {
    // Wait for the latest refresh to hydrate pending candidates before validating
    // linked filters. Rebuild facets only when their pool changes, not per keystroke.
    var nextFacetsKey = state.listing + ':' + state.manifest;
    if (facetsKey !== nextFacetsKey) {
      populateFacets();
      facetsKey = state.listing + ':' + state.manifest;
    }
    var searchIndex = state.manifest === 'not_validated' ? publishedIndex.concat(pendingIndex) : publishedIndex;
    var only = state.listing === 'low_signal' ? isLowSignal : null;
    var hide = state.listing === 'standard' ? isLowSignal : null;
    var found = searchPlugins(searchIndex, { category: state.cat, source: state.source, manifest: state.manifest, language: state.language, only: only, hide: hide, query: state.q });
    // 相近结果始终排在完全匹配之后，排序只在各自内部进行。
    var rows = order(found.plugins.slice(0, found.exact)).concat(order(found.plugins.slice(found.exact)));
    var elsewhere = !rows.length && state.q && filtered()
      ? searchPlugins(publishedIndex, { query: state.q, hide: isLowSignal }).exact : 0;
    render({ ...found, rows: rows, query: state.q, elsewhere: elsewhere });
  }

  /* 分类首屏文件只有列表的前面一部分，result.total 是整个列表的条数。 */
  function render(result) {
    results.show(result, state.limit);
    upToDate = true;
    var pendingCount = result.rows.filter(HR.pendingReview).length;
    var english = window.HRI18N.locale === 'en-US';
    note.innerHTML = resultCount(result, english) + (pendingCount ? ' · ' + pendingCount + (english ? ' candidates need a valid ' : ' 个候选仓库待补充 ') + bundleTerm(english) : '')
      + (result.hidden ? ' · <button class="fb-link" type="button" data-show-all-listings>' + result.hidden.toLocaleString() + (english ? ' low-signal entries hidden — show all' : ' 个低信号条目已隐藏，显示全部') + '</button>' : '');
    clearBtn.textContent = english ? 'Clear filters' : '清除筛选';
    clearBtn.hidden = !filtered() && state.listing === 'standard';
    document.getElementById('load-more-wrap').hidden = results.total <= state.limit;
    syncUrl();
    // 只有相近结果也算没搜到，这样统计才看得出缺哪些说法。
    HR.trackSearch({ query: state.q, category: state.cat, results: state.q ? result.exact : results.total, narrowed: !clearBtn.hidden });
    if (saved) restoreScroll(list.querySelectorAll('.prow'), saved);
    saved = null;
  }

  /* 默认列表的开头是构建时生成的小文件，点分类和加载更多不必等完整目录。 */
  async function firstScreen() {
    var prefix = document.documentElement.dataset.registryViews;
    if (hydrated || !prefix || state.q || state.listing !== 'standard'
      || state.source !== 'all' || state.manifest !== 'all' || state.language !== 'all') return null;
    var suffix = '-' + encodeURIComponent(state.cat) + '-' + encodeURIComponent(state.sort) + '.json';
    if (!views.has(suffix)) {
      views.set(suffix, loadBrowseView(new URL(prefix + suffix, document.baseURI)).catch(function () {
        views.delete(suffix);
        return null;
      }));
    }
    var view = await views.get(suffix);
    return view && view.plugins.length >= Math.min(state.limit, view.total) ? view : null;
  }

  function setBusy(busy) {
    list.setAttribute('aria-busy', String(busy));
    moreBtn.setAttribute('aria-busy', String(busy));
    if (busy) return;
    clearTimeout(waitTimer);
    waitTimer = null; waitExplained = false;
  }

  function showLoading() {
    var english = window.HRI18N.locale === 'en-US';
    setBusy(true);
    // Typing on during one long download must not hide what is taking so long.
    if (!waitExplained) note.textContent = state.q ? (english ? 'Searching…' : '正在搜索…') : (english ? 'Loading…' : '正在加载…');
  }

  function explainLongWait() {
    if (waitTimer) return;
    waitTimer = setTimeout(function () {
      waitExplained = true;
      note.textContent = window.HRI18N.locale === 'en-US' ? 'Downloading the full directory. This is only slow the first time…' : '正在下载完整目录，只有第一次会慢…';
    }, 2000);
  }

  function showFailure(error) {
    var english = window.HRI18N.locale === 'en-US';
    // A deployment replaces the data files, so an old tab can only reload.
    var outdated = error && error.status === 404;
    setBusy(false);
    note.innerHTML = (outdated
      ? (english ? 'The directory was just updated.' : '目录刚更新过。')
      : (english ? 'Loading failed. This is still the previous list.' : '加载失败，下面仍是之前的列表。'))
      + ' <button class="fb-link" type="button" data-retry-load' + (outdated ? '="reload"' : '') + '>'
      + (outdated ? (english ? 'Reload the page' : '刷新页面') : (english ? 'Try again' : '重试')) + '</button>';
  }

  async function refresh() {
    var version = ++refreshVersion;
    typing.cancel();
    upToDate = false;
    if (!hydrated || (state.manifest === 'not_validated' && !pendingReady)) showLoading();
    try {
      var view = await firstScreen();
      if (version !== refreshVersion) return;
      if (view) {
        HR.registry.categories = view.categories;
        render({ rows: view.plugins, exact: view.plugins.length, total: view.total, hidden: view.hidden, query: '' });
      } else {
        if (!hydrated) explainLongWait();
        await hydrate(state.manifest === 'not_validated');
        if (version !== refreshVersion) return;
        apply();
      }
      setBusy(false);
      // "partial": the list is right, but HR.PUBLISHED is not loaded yet.
      document.documentElement.dataset.registryHydration = view ? 'partial' : 'ready';
    } catch (error) {
      if (version !== refreshVersion) return;
      document.documentElement.dataset.registryHydration = 'failed';
      showFailure(error);
    }
  }

  /* 列表多半在屏幕外：点了条件就把分类和结果带到眼前。 */
  function revealResults() {
    if (list.getBoundingClientRect().top < window.innerHeight * 0.7) return;
    var top = document.querySelector('.toolbar').getBoundingClientRect().top - document.querySelector('.topbar').offsetHeight - 8;
    window.scrollBy({ top: top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  var searchBox = document.getElementById('q');
  if (!early.composing) searchBox.value = state.q;
  ['source', 'manifest', 'listing', 'language', 'sort'].forEach(function (id) {
    var select = document.getElementById(id);
    if ([...select.options].some(function (option) { return option.value === state[id]; })) select.value = state[id];
  });
  syncCategorySelection();
  // Typing usually follows, so the download can start with the click.
  searchBox.addEventListener('focus', function () { HR.startRegistryLoad().catch(function () {}); });
  searchBox.addEventListener('keydown', function (event) { if (event.key === 'Enter' && !event.isComposing) revealResults(); });
  var typing = listenToSearchInput(searchBox, function (value) { state.q = value; state.limit = 60; upToDate = false; }, refresh);
  document.getElementById('source').addEventListener('change', function (event) { state.source = event.target.value; state.limit = 60; refresh(); });
  document.getElementById('manifest').addEventListener('change', function (event) { state.manifest = event.target.value; state.limit = 60; refresh(); });
  function setListing(value) {
    state.listing = value; state.limit = 60;
    document.getElementById('listing').value = value;
    refresh();
  }
  document.getElementById('listing').addEventListener('change', function (event) { setListing(event.target.value); });
  note.addEventListener('click', function (event) {
    if (event.target.closest('[data-show-all-listings]')) setListing('all');
    var retry = event.target.closest('[data-retry-load]');
    if (!retry) return;
    if (retry.dataset.retryLoad !== 'reload') { refresh(); return; }
    syncUrl();
    location.reload();
  });
  document.getElementById('language').addEventListener('change', function (event) { state.language = event.target.value; state.limit = 60; refresh(); });
  document.getElementById('sort').addEventListener('change', function (event) { state.sort = event.target.value; state.limit = 60; refresh(); });
  function clearFilters() {
    state.cat = 'all'; state.source = 'all'; state.manifest = 'all'; state.language = 'all'; state.listing = 'standard'; state.limit = 60;
    ['source', 'manifest', 'language', 'listing'].forEach(function (id) { document.getElementById(id).value = state[id]; });
    syncCategorySelection();
    focusList();
    refresh();
  }
  /* 按钮用完就消失，焦点放到列表上，否则键盘用户会被送回页首。放到搜索框会在手机上弹出键盘。 */
  function focusList() { list.focus({ preventScroll: true }); }
  clearBtn.addEventListener('click', clearFilters);
  list.addEventListener('click', function (event) {
    if (event.target.closest('[data-search-everywhere]')) clearFilters();
    else if (event.target.closest('[data-show-all-listings]')) { focusList(); setListing('all'); }
  });
  moreBtn.addEventListener('click', async function () {
    var from = results.shown || list.querySelectorAll('.prow').length;
    state.limit = state.limit < 60 ? 60 : state.limit + 60;
    if (upToDate && results.loaded >= Math.min(state.limit, results.total)) {
      results.more(state.limit);
      document.getElementById('load-more-wrap').hidden = results.total <= state.limit;
    } else await refresh();
    // 等待下载时访客可能已经去做别的，不要抢走焦点。
    if (document.activeElement === moreBtn || document.activeElement === document.body) results.focusRow(from);
  });
  window.addEventListener('pagehide', function () { if (results.total) rememberPosition(list.querySelectorAll('.prow'), state.limit); });
  document.getElementById('chips').addEventListener('click', function (event) {
    var chip = event.target.closest('.chip'); if (!chip) return;
    state.cat = chip.dataset.cat; state.limit = 60;
    syncCategorySelection();
    refresh(); revealResults();
  });
  document.querySelector('.intent-row').addEventListener('click', function (event) {
    var button = event.target.closest('[data-intent]'); if (!button) return;
    searchBox.value = button.dataset.intent; state.q = button.dataset.intent; state.limit = 60;
    refresh(); revealResults();
    // Focusing on a phone opens the keyboard over the results.
    if (matchMedia('(pointer: fine)').matches) searchBox.focus({ preventScroll: true });
  });
  async function openInstall(button) {
    button.removeAttribute('aria-busy');
    button.disabled = true; var original = button.textContent;
    button.textContent = window.HRI18N.locale === 'en-US' ? 'Loading…' : '加载中…';
    try { HR.openInstallDialog(await HR.loadPluginDetail(button.dataset.installPlugin)); button.textContent = original; }
    catch (error) { button.textContent = window.HRI18N.locale === 'en-US' ? 'Unable to load' : '加载失败'; }
    finally { button.disabled = false; }
  }
  list.addEventListener('click', function (event) {
    var button = event.target.closest('[data-install-plugin]');
    if (button) openInstall(button);
  });
  document.addEventListener('keydown', function (event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'k') { event.preventDefault(); searchBox.focus(); }
  });

  document.getElementById('typer').textContent = 'dsh plugin --profile web add github:owner/plugin';
  HR.updateFreshness({ generatedAt: document.documentElement.dataset.generatedAt });
  var prerendered = document.documentElement.dataset.registryPrerendered === 'true';
  if (!prerendered || early.more || (saved && saved.limit > 8) || state.q || state.cat !== 'all' || state.source !== 'all' || state.manifest !== 'all'
    || state.language !== 'all' || state.listing !== 'standard' || state.sort !== 'relevance') refresh();
  else { saved = null; state.limit = document.querySelectorAll('#list .prow').length; }
  if (early.reveal) revealResults();
  if (early.install) openInstall(early.install);
})();
