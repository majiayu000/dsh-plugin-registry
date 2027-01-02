/*
 * Anonymous usage events. docs/analytics.md lists the fields and the queries
 * that read them; policy.html tells visitors what is recorded.
 *
 * Every request spends one of a limited number of daily Functions invocations,
 * so events are queued and a page visit sends at most one request. Tracking is
 * a side path: a failure must stay invisible to the visitor. Local development
 * prints each event instead of staying silent.
 */
var MAX_EVENTS = 20
var SEARCH_SETTLE_MS = 1500
var HIDDEN_SEND_MS = 5 * 60 * 1000
var IN_BROWSER = typeof location !== 'undefined'
var LOCAL_DEV = IN_BROWSER && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)

var queue = []
var sent = false
var hiddenTimer = null
var settleTimer = null
var pendingSearch = null
/* The homepage's current query and category; null on every other page. */
var browsing = IN_BROWSER && onHomepage(location.pathname) ? browsingFrom(location.search) : null

function onHomepage(pathname) {
  return pathname === '/' || pathname === '/index.html'
}

function browsingFrom(search) {
  var params = new URLSearchParams(search)
  return { query: (params.get('q') || '').trim(), category: params.get('category') || 'all' }
}

function browsingOrigin(state) {
  if (state.query) return 'search'
  return state.category === 'all' ? 'list' : 'category'
}

/** How the visitor reached the plugin. The homepage keeps its query in the URL, so a referrer from it still shows one. */
export function eventOrigin(state, referrer, siteOrigin) {
  if (state) return browsingOrigin(state)
  try {
    var url = new URL(referrer)
    if (url.origin !== siteOrigin) return 'external'
    return onHomepage(url.pathname) ? browsingOrigin(browsingFrom(url.search)) : 'site'
  } catch {
    return 'external'
  }
}

/** Describe a query without its text. Only wording that the page itself suggests is named. */
export function describeQuery(query, suggestions) {
  var han = /\p{Script=Han}/u.test(query)
  var latin = /[a-z]/i.test(query)
  return {
    length: Math.min(Array.from(query).length, 100),
    script: han && latin ? 'mixed' : han ? 'han' : latin ? 'latin' : 'other',
    preset: suggestions.indexOf(query) === -1 ? '' : query
  }
}

function enqueue(event) {
  if (LOCAL_DEV) console.debug('[track] ' + (sent ? 'dropped after sending ' : 'queued ') + JSON.stringify(event))
  if (sent) return
  if (queue.length >= MAX_EVENTS) {
    /* A page left open can collect many searches. Copies and clicks are rarer and matter more. */
    var oldestSearch = queue.findIndex(function (item) { return !item.pluginId })
    if (!event.pluginId || oldestSearch === -1) return
    queue.splice(oldestSearch, 1)
  }
  queue.push(event)
}

function settleSearch() {
  clearTimeout(settleTimer)
  if (pendingSearch) enqueue(pendingSearch)
  pendingSearch = null
}

/** Record a view, copy, or outbound click for one plugin. */
export function trackPluginEvent(pluginId, event) {
  settleSearch()
  enqueue({
    event: event,
    pluginId: pluginId,
    surface: browsing ? 'home' : 'detail',
    origin: eventOrigin(browsing, document.referrer, location.origin)
  })
}

/**
 * Report what the homepage lists after a render: { query, category, results, narrowed },
 * where narrowed says whether any filter was active. Only a changed query or category
 * counts, once the visitor stops typing. A state that came with the link is not a new search.
 */
export function trackSearch(state) {
  var previous = browsing || { query: '', category: 'all' }
  var query = state.query || ''
  var category = state.category || 'all'
  var queryChanged = query !== previous.query
  if (!queryChanged && category === previous.category) return
  browsing = { query: query, category: category }
  if (queryChanged) pendingSearch = null
  else settleSearch()
  clearTimeout(settleTimer)
  var context = { category: category, results: state.results, narrowed: Boolean(state.narrowed) }
  if (queryChanged && query) {
    var suggestions = Array.from(document.querySelectorAll('[data-intent]'), function (button) { return button.dataset.intent })
    pendingSearch = Object.assign({ event: 'search' }, context, describeQuery(query, suggestions))
  } else if (category !== previous.category && category !== 'all') {
    pendingSearch = Object.assign({ event: 'filter' }, context)
  }
  if (pendingSearch) settleTimer = setTimeout(settleSearch, SEARCH_SETTLE_MS)
}

function send() {
  clearTimeout(hiddenTimer)
  settleSearch()
  if (sent || !queue.length) return
  sent = true
  var body = JSON.stringify({ events: queue })
  queue = []
  if (LOCAL_DEV) console.debug('[track] sending ' + body)
  try {
    if (navigator.sendBeacon && navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' }))) return
    fetch('/api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true })
      .catch(function () { /* best-effort analytics; failures must stay invisible */ })
  } catch (error) {
    /* best-effort analytics; failures must stay invisible */
  }
}

if (IN_BROWSER) {
  addEventListener('pagehide', send)
  /* A page restored by the Back button is a new visit with its own events. */
  addEventListener('pageshow', function (event) { if (event.persisted) sent = false })
  /*
   * Opening a GitHub tab also hides this page, and the visitor often comes back
   * to copy the command. A hidden page therefore waits before it spends its only
   * request. Phones may discard a hidden page without another event, so they send
   * at once.
   */
  document.addEventListener('visibilitychange', function () {
    clearTimeout(hiddenTimer)
    if (document.visibilityState !== 'hidden') return
    if (matchMedia('(hover: none) and (pointer: coarse)').matches) send()
    else hiddenTimer = setTimeout(send, HIDDEN_SEND_MS)
  })
}
