import assert from 'node:assert/strict'
import test from 'node:test'
import { createQuotaWaits, fetchJson, rateLimitWaitMs } from '../scripts/github-fetch.mjs'

function headersOf(values) {
  return { get: name => (name in values ? values[name] : null) }
}

test('GitHub requests retry when reading a successful response body is terminated', async () => {
  const originalFetch = globalThis.fetch
  const originalWarn = console.warn
  let calls = 0

  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return {
        ok: true,
        json: async () => { throw new TypeError('terminated') },
      }
    }
    return {
      ok: true,
      json: async () => ({ data: { recovered: true } }),
    }
  }
  console.warn = () => {}

  try {
    assert.deepEqual(await fetchJson('https://api.github.com/graphql'), { data: { recovered: true } })
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
    console.warn = originalWarn
  }
})

test('GitHub requests retry when a successful response body is empty or truncated JSON', async () => {
  const originalFetch = globalThis.fetch
  const originalWarn = console.warn
  let calls = 0

  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return {
        ok: true,
        json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
      }
    }
    return {
      ok: true,
      json: async () => ({ data: { recovered: true } }),
    }
  }
  console.warn = () => {}

  try {
    assert.deepEqual(await fetchJson('https://api.github.com/graphql'), { data: { recovered: true } })
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
    console.warn = originalWarn
  }
})

test('GitHub requests surface truncated JSON as a retryable gateway-class error', async () => {
  const originalFetch = globalThis.fetch
  const originalWarn = console.warn

  globalThis.fetch = async () => ({
    ok: true,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
  })
  console.warn = () => {}

  try {
    await assert.rejects(
      fetchJson('https://api.github.com/graphql'),
      error => {
        assert.match(String(error.message), /502 Bad Gateway: empty or invalid JSON response/)
        assert.match(String(error.message), /api\.github\.com\/graphql/)
        assert.ok(error.cause instanceof SyntaxError)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
    console.warn = originalWarn
  }
})

test('rate-limit backoff prefers retry-after over the primary reset window', () => {
  const response = {
    headers: headersOf({
      'retry-after': '47',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1_000) + 3_600),
    }),
  }

  assert.equal(rateLimitWaitMs(response, 0), 47_000)
})

test('rate-limit backoff grows exponentially when GitHub sends no pacing headers', () => {
  const response = { headers: headersOf({}) }

  assert.equal(rateLimitWaitMs(response, 0), 5_000)
  assert.equal(rateLimitWaitMs(response, 1), 10_000)
  assert.equal(rateLimitWaitMs(response, 4), 80_000)
  assert.equal(rateLimitWaitMs(response, 9), 120_000)
})

test('rate-limit backoff waits for the reset timestamp only once the budget is exhausted', () => {
  const reset = String(Math.floor(Date.now() / 1_000) + 30)

  const exhausted = {
    headers: headersOf({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }),
  }
  const wait = rateLimitWaitMs(exhausted, 0)
  assert.ok(wait > 25_000 && wait <= 31_000, `expected a wait near the reset window, got ${wait}`)

  // A secondary rate limit still reports plenty of primary budget, so its reset timestamp can
  // be an hour away and must not be mistaken for the wait this request needs.
  const secondaryLimit = {
    headers: headersOf({ 'x-ratelimit-remaining': '4966', 'x-ratelimit-reset': reset }),
  }
  assert.equal(rateLimitWaitMs(secondaryLimit, 0), 5_000)
})

test('GitHub requests retry a secondary rate limit instead of failing the sync', async () => {
  const originalFetch = globalThis.fetch
  const originalWarn = console.warn
  let calls = 0

  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return {
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        headers: headersOf({ 'retry-after': '1', 'x-ratelimit-remaining': '4966' }),
      }
    }
    return { ok: true, json: async () => ({ data: { recovered: true } }) }
  }
  console.warn = () => {}

  try {
    assert.deepEqual(await fetchJson('https://api.github.com/graphql'), { data: { recovered: true } })
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
    console.warn = originalWarn
  }
})

test('a spent rate-limit budget fails without consuming the transient retry budget', async () => {
  const originalFetch = globalThis.fetch
  const originalWarn = console.warn
  let calls = 0

  globalThis.fetch = async () => {
    calls += 1
    return {
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      headers: headersOf({ 'retry-after': '1' }),
    }
  }
  console.warn = () => {}

  try {
    await assert.rejects(
      fetchJson('https://api.github.com/graphql'),
      /403 Forbidden: https:\/\/api\.github\.com\/graphql/,
    )
    assert.equal(calls, 6)
  } finally {
    globalThis.fetch = originalFetch
    console.warn = originalWarn
  }
})

function quotaSpent(minutes) {
  return headersOf({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1_000) + minutes * 60) })
}

function mockRequests(t, responses) {
  const waits = []
  t.mock.method(console, 'warn', () => {})
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { waits.push(ms); queueMicrotask(callback) })
  const request = t.mock.method(globalThis, 'fetch', async () => responses[Math.min(request.mock.callCount(), responses.length - 1)])
  return { waits, calls: () => request.mock.callCount() }
}

test('a spent quota is retried once at its reset instead of every two minutes', async t => {
  const { waits, calls } = mockRequests(t, [
    { ok: false, status: 403, statusText: 'Forbidden', headers: quotaSpent(20) },
    { ok: true, json: async () => ({ data: { recovered: true } }) },
  ])
  assert.deepEqual(await fetchJson('https://api.github.com/graphql'), { data: { recovered: true } })
  assert.equal(calls(), 2)
  assert.ok(waits[0] > 19 * 60_000 && waits[0] <= 21 * 60_000, `waited ${waits[0]} ms`)
})

test('a quota that resets too late for this run fails at once and names the reset time', async t => {
  const { waits, calls } = mockRequests(t, [{ ok: false, status: 403, statusText: 'Forbidden', headers: quotaSpent(55) }])
  await assert.rejects(fetchJson('https://api.github.com/graphql'), /403 Forbidden.*quota resets at \d{4}-\d\d-\d\dT/)
  assert.equal(calls(), 1)
  assert.deepEqual(waits, [])
})

test('a GraphQL quota error sent as HTTP 200 is retried, and other GraphQL errors are returned', async t => {
  const limited = { ok: true, status: 200, headers: headersOf({ 'retry-after': '3' }), json: async () => ({ errors: [{ type: 'RATE_LIMITED' }] }) }
  const partial = { data: { r0: null }, errors: [{ type: 'NOT_FOUND', path: ['r0'] }] }
  const { waits, calls } = mockRequests(t, [limited, { ok: true, json: async () => partial }])
  assert.deepEqual(await fetchJson('https://api.github.com/graphql'), partial)
  assert.equal(calls(), 2)
  assert.deepEqual(waits, [3_000])
})

const secondaryLimit = { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }

test('a limit sent as HTTP 200 with only a message waits as retry-after says and never becomes a result', async t => {
  const reply = body => ({ ok: true, status: 200, headers: headersOf({ 'retry-after': '60' }), json: async () => body })
  const once = mockRequests(t, [reply(secondaryLimit), reply({ data: null, errors: [secondaryLimit] }), reply({ data: { r0: null } })])
  assert.deepEqual(await fetchJson('https://api.github.com/graphql'), { data: { r0: null } })
  assert.deepEqual(once.waits, [60_000, 60_000])
  t.mock.restoreAll()

  const always = mockRequests(t, [reply(secondaryLimit)])
  await assert.rejects(fetchJson('https://api.github.com/graphql'), /429 GraphQL rate limit/)
  assert.equal(always.calls(), 6)
})

test('a GraphQL answer without data and errors fails after three attempts', async t => {
  for (const body of [{}, null, { data: null }, { message: 'Something went wrong' }]) {
    const { calls } = mockRequests(t, [{ ok: true, status: 200, json: async () => body }])
    await assert.rejects(fetchJson('https://api.github.com/graphql'), /GitHub GraphQL answered without data/)
    assert.equal(calls(), 3)
    t.mock.restoreAll()
  }
  // Only GraphQL wraps its answers.
  mockRequests(t, [{ ok: true, status: 200, json: async () => ({ items: [] }) }])
  assert.deepEqual(await fetchJson('https://api.github.com/search/repositories?q=x'), { items: [] })
})

test('parallel requests waiting for the same reset use the wait budget once', () => {
  let time = 0
  const reserve = createQuotaWaits({ budgetMs: 30, now: () => time })
  assert.equal(reserve(20), true)
  assert.equal(reserve(20), true)
  assert.equal(reserve(25), true)
  assert.equal(reserve(31), false)
  time = 25
  assert.equal(reserve(6), false)
  assert.equal(reserve(5), true)
})
