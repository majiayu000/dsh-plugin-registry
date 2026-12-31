window.HR_DEFER_REGISTRY = true;

async function startBrowsePage() {
await import('/assets/i18n.js');
await import('/assets/plugins.js');
const { createPluginSearchIndex, searchContext, searchPlugins } = await import('/assets/registry-search.js');
const { rankPlugins } = await import('/assets/registry-ranking.js');
const { partitionListing, totalRepositoryStars } = await import('/assets/listing-quality.js');
const { createResultList, resultCount } = await import('/assets/browse-results.js');
const { rememberPosition, restoreScroll, savedPosition } = await import('/assets/browse-position.js');
const { listenToSearchInput } = await import('/assets/search-input.js');

(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var saved = savedPosition();
  var state = {
    q: params.get('q') || document.getElementById('q').value.trim() || '', cat: params.get('category') || 'all', source: params.get('source') || 'all',
    manifest: params.get('manifest') || 'all', language: params.get('language') || 'all', listing: params.get('listing') || 'standard',
    sort: params.get('sort') || 'relevance', limit: saved ? saved.limit : document.documentElement.dataset.registryPrerendered === 'true' ? 8 : 60
  };
  var list = document.getElementById('list');
  var note = document.getElementById('list-note');
  var clearBtn = document.getElementById('clear-filters');
  var results = createResultList(list, function (plugin, index) { return HR.row(plugin, index); }, function () { return window.HRI18N.locale === 'en-US'; });
  // 一次浏览里按同一时刻算分：数万条的推荐分只算一次，翻页时顺序也不会变。
  var rankedAt = Date.now();
  var upToDate = false;
  var publishedIndex = [], pendingIndex = [], hydrated = false;
  var pendingLoad = null, refreshVersion = 0, facetsKey = null;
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
    history.replaceState(history.state, '', location.pathname + (next.size ? '?' + next.toString() : '') + location.hash);
  }

  function filtered() {
    return state.cat !== 'all' || state.source !== 'all' || state.manifest !== 'all' || state.language !== 'all' || state.listing === 'low_signal';
  }

  function order(plugins) {
    if (state.sort === 'relevance') return state.q ? plugins : rankPlugins(plugins, { now: rankedAt });
    // ISO 时间按字符串直接比较；localeCompare 在几万条上要慢几十倍。
    function newest(a, b) { return a < b ? 1 : a > b ? -1 : 0; }
    return plugins.slice().sort(function (a, b) {
      var delta = state.sort === 'forks' ? (b.forks || 0) - (a.forks || 0)
        : state.sort === 'new' ? newest(String(a.pushedAt || ''), String(b.pushedAt || ''))
          : state.sort === 'added' ? newest(String(a.addedAt || a.firstSeenAt || ''), String(b.addedAt || b.firstSeenAt || ''))
            : state.sort === 'manifest' ? Number(HR.manifestShapeValidated(b)) - Number(HR.manifestShapeValidated(a)) : 0;
      return delta || (b.stars || 0) - (a.stars || 0);
    });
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
    var hiddenCount = found.hidden;
    var elsewhere = !rows.length && state.q && filtered()
      ? searchPlugins(publishedIndex, { query: state.q, hide: isLowSignal }).exact : 0;
    var result = { ...found, rows: rows, query: state.q, elsewhere: elsewhere };
    results.show(result, state.limit);
    upToDate = true;
    var pendingCount = rows.filter(HR.pendingReview).length;
    var english = window.HRI18N.locale === 'en-US';
    note.innerHTML = resultCount(result, english) + (pendingCount ? ' · ' + pendingCount + (english ? ' candidates need a valid ' : ' 个候选仓库待补充 ') + bundleTerm(english) : '')
      + (hiddenCount ? ' · <button class="fb-link" type="button" data-show-all-listings>' + hiddenCount.toLocaleString() + (english ? ' low-signal entries hidden — show all' : ' 个低信号条目已隐藏，显示全部') + '</button>' : '');
    clearBtn.textContent = english ? 'Clear filters' : '清除筛选';
    clearBtn.hidden = !filtered() && state.listing === 'standard';
    document.getElementById('load-more-wrap').hidden = rows.length <= state.limit;
    syncUrl();
    if (saved) restoreScroll(list.querySelectorAll('.prow'), saved);
    saved = null;
  }

  async function refresh() {
    var version = ++refreshVersion;
    typing.cancel();
    upToDate = false;
    note.textContent = window.HRI18N.locale === 'en-US' ? 'Loading search index…' : '正在加载搜索索引…';
    try {
      await hydrate(state.manifest === 'not_validated');
      if (version !== refreshVersion) return;
      apply();
      document.documentElement.dataset.registryHydration = 'ready';
    } catch (error) {
      if (version !== refreshVersion) return;
      document.documentElement.dataset.registryHydration = 'failed';
      note.textContent = window.HRI18N.locale === 'en-US' ? 'Plugin search is temporarily unavailable.' : '插件搜索暂时无法加载，请稍后重试。';
    }
  }

  document.getElementById('q').value = state.q;
  var typing = listenToSearchInput(document.getElementById('q'), function (value) { state.q = value; state.limit = 60; upToDate = false; }, refresh);
  document.getElementById('source').addEventListener('change', function (event) { state.source = event.target.value; state.limit = 60; refresh(); });
  document.getElementById('manifest').addEventListener('change', function (event) { state.manifest = event.target.value; state.limit = 60; refresh(); });
  function setListing(value) {
    state.listing = value; state.limit = 60;
    document.getElementById('listing').value = value;
    refresh();
  }
  document.getElementById('listing').addEventListener('change', function (event) { setListing(event.target.value); });
  note.addEventListener('click', function (event) { if (event.target.closest('[data-show-all-listings]')) setListing('all'); });
  document.getElementById('language').addEventListener('change', function (event) { state.language = event.target.value; state.limit = 60; refresh(); });
  document.getElementById('sort').addEventListener('change', function (event) { state.sort = event.target.value; state.limit = 60; refresh(); });
  function clearFilters() {
    state.cat = 'all'; state.source = 'all'; state.manifest = 'all'; state.language = 'all'; state.listing = 'standard'; state.limit = 60;
    ['source', 'manifest', 'language', 'listing'].forEach(function (id) { document.getElementById(id).value = state[id]; });
    syncCategorySelection();
    // 按钮用完就消失，焦点交回搜索框，否则键盘用户会被送回页首。
    document.getElementById('q').focus({ preventScroll: true });
    refresh();
  }
  clearBtn.addEventListener('click', clearFilters);
  list.addEventListener('click', function (event) {
    if (event.target.closest('[data-search-everywhere]')) clearFilters();
    else if (event.target.closest('[data-show-all-listings]')) { document.getElementById('q').focus({ preventScroll: true }); setListing('all'); }
  });
  document.getElementById('load-more').addEventListener('click', async function () {
    var from = results.shown || list.querySelectorAll('.prow').length;
    state.limit += 60;
    if (upToDate) {
      results.more(state.limit);
      document.getElementById('load-more-wrap').hidden = results.total <= state.limit;
    } else await refresh();
    results.focusRow(from);
  });
  window.addEventListener('pagehide', function () { if (results.total) rememberPosition(list.querySelectorAll('.prow'), state.limit); });
  document.getElementById('chips').addEventListener('click', function (event) {
    var chip = event.target.closest('.chip'); if (!chip) return;
    state.cat = chip.dataset.cat; state.limit = 60;
    syncCategorySelection();
    refresh();
  });
  document.querySelector('.intent-row').addEventListener('click', function (event) {
    var button = event.target.closest('[data-intent]'); if (!button) return;
    var input = document.getElementById('q'); input.value = button.dataset.intent; state.q = button.dataset.intent; state.limit = 60;
    refresh(); input.focus();
  });
  list.addEventListener('click', async function (event) {
    var button = event.target.closest('[data-install-plugin]'); if (!button) return;
    button.disabled = true; var original = button.textContent;
    button.textContent = window.HRI18N.locale === 'en-US' ? 'Loading…' : '加载中…';
    try { HR.openInstallDialog(await HR.loadPluginDetail(button.dataset.installPlugin)); button.textContent = original; }
    catch (error) { button.textContent = window.HRI18N.locale === 'en-US' ? 'Unable to load' : '加载失败'; }
    finally { button.disabled = false; }
  });
  document.addEventListener('keydown', function (event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'k') { event.preventDefault(); document.getElementById('q').focus(); }
  });

  document.getElementById('typer').textContent = 'dsh plugin --profile web add github:owner/plugin';
  HR.updateFreshness({ generatedAt: document.documentElement.dataset.generatedAt });
  var needsImmediateResults = state.q || state.cat !== 'all' || state.source !== 'all' || state.manifest !== 'all' || state.language !== 'all' || state.listing !== 'standard' || state.sort !== 'relevance';
  if (needsImmediateResults && !saved) state.limit = 60;
  if (needsImmediateResults || (saved && saved.limit > 8) || document.documentElement.dataset.registryPrerendered !== 'true') refresh();
})();
}

if (document.documentElement.dataset.registryPrerendered === 'true' && document.documentElement.dataset.enhancementBoot !== 'ready') {
  requestAnimationFrame(function () { requestAnimationFrame(startBrowsePage); });
} else {
  startBrowsePage();
}
