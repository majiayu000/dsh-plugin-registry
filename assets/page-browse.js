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
  var moreNote = document.getElementById('load-more-note');
  // 进度和失败写在刚操作的地方：点「加载更多」时，列表上方的说明在屏幕外很远。
  var status = note;
  var clearBtn = document.getElementById('clear-filters');
  var moreBtn = document.getElementById('load-more');
  var results = createResultList(list, function (plugin, index) { return HR.row(plugin, index); }, function () { return window.HRI18N.locale === 'en-US'; });
  // 屏幕上的列表符合当前条件；换条件没加载成功时为 false。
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

  /* 控件里没有的值（打错的，或者已经取消的选项）改回默认，也就是第一项。 */
  function syncSelect(id) {
    var select = document.getElementById(id);
    if (![...select.options].some(function (option) { return option.value === state[id]; })) state[id] = select.options[0].value;
    select.value = state[id];
  }

  function populateFacets() {
    var pool = listingPool();
    var chips = document.getElementById('chips');
    var focused = chips.contains(document.activeElement) && document.activeElement.dataset.cat;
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
    // 按钮是重新生成的，用键盘选分类的人不能因此回到页首。
    if (focused) [...chips.children].find(function (chip) { return chip.dataset.cat === focused; })?.focus({ preventScroll: true });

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
    syncSelect('language');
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
    return state.sort === 'relevance' && state.q ? plugins : orderPlugins(plugins, state.sort, HR.registry);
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
  async function firstScreen(rows) {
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
    return view && view.plugins.length >= Math.min(rows, view.total) ? view : null;
  }

  function setBusy(busy) {
    list.setAttribute('aria-busy', String(busy));
    moreBtn.setAttribute('aria-busy', String(busy));
    moreNote.textContent = '';
    if (busy) return;
    clearTimeout(waitTimer);
    waitTimer = null; waitExplained = false;
  }

  function showLoading() {
    var english = window.HRI18N.locale === 'en-US';
    setBusy(true);
    // Typing on during one long download must not hide what is taking so long.
    if (waitExplained) status.textContent = english ? 'Downloading the full directory. This is only slow the first time…' : '正在下载完整目录，只有第一次会慢…';
    else status.textContent = state.q ? (english ? 'Searching…' : '正在搜索…') : (english ? 'Loading…' : '正在加载…');
  }

  function explainLongWait() {
    if (waitTimer) return;
    waitTimer = setTimeout(function () {
      waitExplained = true;
      showLoading();
    }, 2000);
  }

  function showFailure(error) {
    var english = window.HRI18N.locale === 'en-US';
    // A deployment replaces the data files, so an old tab can only reload.
    var outdated = error && error.status === 404;
    setBusy(false);
    status.innerHTML = (outdated
      ? (english ? 'The directory was just updated.' : '目录刚更新过。')
      : status === moreNote ? (english ? 'Loading failed.' : '加载失败。')
      : (english ? 'Loading failed. This is still the previous list.' : '加载失败，下面仍是之前的列表。'))
      + ' <button class="fb-link" type="button" data-retry-load' + (outdated ? '="reload"' : '') + '>'
      + (outdated ? (english ? 'Reload the page' : '刷新页面') : (english ? 'Try again' : '重试')) + '</button>';
  }

  /* rows 是「加载更多」要的总行数，加载成功才记入 state。画出了新列表就返回 true。 */
  async function refresh(rows) {
    var version = ++refreshVersion, limit = rows || state.limit;
    typing.cancel();
    status = rows ? moreNote : note;
    if (!rows) upToDate = false;
    if (!hydrated || (state.manifest === 'not_validated' && !pendingReady)) showLoading();
    try {
      var view = await firstScreen(limit);
      if (version !== refreshVersion) return false;
      if (!view) {
        if (!hydrated) explainLongWait();
        await hydrate(state.manifest === 'not_validated');
        if (version !== refreshVersion) return false;
      }
      state.limit = limit;
      if (view) {
        HR.registry.categories = view.categories;
        HR.registry.harness = view.harness;
        render({ rows: view.plugins, exact: view.plugins.length, total: view.total, hidden: view.hidden, query: '' });
      } else apply();
      setBusy(false);
      // "partial": the list is right, but HR.PUBLISHED is not loaded yet.
      document.documentElement.dataset.registryHydration = view ? 'partial' : 'ready';
      return true;
    } catch (error) {
      if (version !== refreshVersion) return false;
      document.documentElement.dataset.registryHydration = 'failed';
      showFailure(error);
      return false;
    }
  }

  async function loadMore() {
    var from = results.shown || list.querySelectorAll('.prow').length;
    var limit = upToDate ? state.limit + 60 : Math.max(60, state.limit);
    // 「重试」一按就消失，先把焦点还给旁边的按钮。
    if (moreNote.contains(document.activeElement)) moreBtn.focus();
    if (upToDate && results.loaded >= Math.min(limit, results.total)) {
      state.limit = limit;
      results.more(limit);
      document.getElementById('load-more-wrap').hidden = results.total <= limit;
    } else if (!await refresh(limit)) return;
    // 等待下载时访客可能已经去做别的，不要抢走焦点。
    if (document.activeElement === moreBtn || document.activeElement === document.body) results.focusRow(from);
  }

  /* 列表多半在屏幕外：点了条件就把分类和结果带到眼前。 */
  function revealResults() {
    if (list.getBoundingClientRect().top < window.innerHeight * 0.7) return;
    var top = document.querySelector('.toolbar').getBoundingClientRect().top - document.querySelector('.topbar').offsetHeight - 8;
    window.scrollBy({ top: top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  var searchBox = document.getElementById('q');
  if (!early.composing) searchBox.value = state.q;
  ['source', 'manifest', 'listing', 'sort'].forEach(syncSelect);
  // 候选仓库的语言要等数据到了才知道，所以这里只显示，不核对。
  var languages = document.getElementById('language');
  if ([...languages.options].some(function (option) { return option.value === state.language; })) languages.value = state.language;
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
  function savePosition() { if (results.total) rememberPosition(list.querySelectorAll('.prow'), state.limit); }
  window.addEventListener('pagehide', savePosition);
  function onRetry(event, again) {
    var retry = event.target.closest('[data-retry-load]');
    if (!retry) return;
    if (retry.dataset.retryLoad !== 'reload') { again(); return; }
    syncUrl();
    // Chromium loses what pagehide saves when a script reloads the page.
    savePosition();
    location.reload();
  }
  note.addEventListener('click', function (event) {
    if (event.target.closest('[data-show-all-listings]')) { focusList(); setListing('all'); }
    onRetry(event, function () { focusList(); refresh(); });
  });
  moreNote.addEventListener('click', function (event) { onRetry(event, loadMore); });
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
  // 正在加载时按钮是灰的，再点不重复加。
  moreBtn.addEventListener('click', function () { if (moreBtn.getAttribute('aria-busy') !== 'true') loadMore(); });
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
  function openInstall(button) {
    button.removeAttribute('aria-busy');
    HR.openInstallFrom(button, { id: button.dataset.installPlugin });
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
  if (!prerendered || (saved && saved.limit > 8) || state.q || filtered() || state.listing !== 'standard' || state.sort !== 'relevance') refresh();
  else {
    saved = null; state.limit = document.querySelectorAll('#list .prow').length;
    // 链接里的条件可能在脚本就绪前已经取消，地址和统计都要跟上。
    syncUrl();
    HR.trackSearch({ query: '', category: 'all' });
    if (early.more) loadMore();
  }
  if (early.reveal) revealResults();
  if (early.install) openInstall(early.install);
})();
