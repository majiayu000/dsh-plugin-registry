export const GITHUB_API = 'https://api.github.com'
export const GITHUB_GRAPHQL = `${GITHUB_API}/graphql`
export const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
const USER_AGENT = 'harness-registry-sync'

const headers = {
  accept: 'application/vnd.github+json',
  'user-agent': USER_AGENT,
  'x-github-api-version': '2022-11-28',
  ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
}

export function sleep(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

const TRANSIENT_ATTEMPTS = 3
const RATE_LIMIT_RETRIES = 5
const RATE_LIMIT_BASE_WAIT_MS = 5_000
const RATE_LIMIT_MIN_WAIT_MS = 1_000
const RATE_LIMIT_MAX_WAIT_MS = 120_000
// A spent hourly quota only comes back at its reset, up to an hour away. A sync
// takes about 70 of the job's 110 minutes, so waits beyond the ordinary backoff
// share this budget; a later reset is left to the next scheduled run.
export const QUOTA_WAIT_BUDGET_MS = 30 * 60_000

/** Track how much of the budget is spent; workers waiting for the same reset count once. */
export function createQuotaWaits({ budgetMs = QUOTA_WAIT_BUDGET_MS, now = Date.now } = {}) {
  let spent = 0
  let waitingUntil = 0
  return function reserve(ms) {
    const until = now() + ms
    const extra = Math.max(0, until - Math.max(now(), waitingUntil))
    if (spent + extra > budgetMs) return false
    spent += extra
    waitingUntil = Math.max(waitingUntil, until)
    return true
  }
}

const reserveQuotaWait = createQuotaWaits()

function invalidJsonResponseError(url, cause) {
  // Gateway hiccups often return HTTP 200 with an empty/truncated body. response.json()
  // then throws SyntaxError without a 502/503/504 code, which blocks discovery window splits.
  const error = new Error(`502 Bad Gateway: empty or invalid JSON response from ${url}`)
  error.cause = cause
  return error
}

function exhaustedRateLimitError(status, statusText, url, detail = '') {
  // The rate-limit budget is already spent, so the transient retry path must not spend
  // further requests on this error.
  const error = new Error(`${status} ${statusText}: ${url}${detail}`)
  error.retryable = false
  return error
}

export function rateLimitWaitMs(response, retry) {
  const clamp = ms => Math.min(Math.max(ms, RATE_LIMIT_MIN_WAIT_MS), RATE_LIMIT_MAX_WAIT_MS)
  // Secondary rate limits answer with retry-after and leave x-ratelimit-reset pointing at
  // the primary window, so retry-after has to win whenever GitHub sends it.
  const retryAfter = response.headers?.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds > 0) return clamp(seconds * 1_000)
    const until = Date.parse(retryAfter)
    if (Number.isFinite(until)) return clamp(until - Date.now() + 1_000)
  }
  // Compare the raw header against '0': Number(null) is 0, so a missing budget header would
  // otherwise read as an exhausted budget and wait on a reset timestamp that does not exist.
  const remaining = response.headers?.get('x-ratelimit-remaining')
  const reset = Number(response.headers?.get('x-ratelimit-reset'))
  if (remaining === '0' && Number.isFinite(reset) && reset > 0) {
    // Retrying before the reset cannot succeed, so this wait is not clamped.
    return Math.max(reset * 1_000 - Date.now() + 1_000, RATE_LIMIT_MIN_WAIT_MS)
  }
  return clamp(RATE_LIMIT_BASE_WAIT_MS * 2 ** retry)
}

/**
 * GraphQL can report a limit as HTTP 200: as a typed error, or for a secondary
 * limit as nothing but a message. Any other answer without data or errors is a
 * failure too. Read as a result, it would mean that no repository exists.
 */
function isGraphqlRateLimit(body, url) {
  const errors = Array.isArray(body?.errors) ? body.errors : []
  if (errors.some(error => error?.type === 'RATE_LIMITED' || error?.type === 'RATE_LIMIT')) return true
  if (body?.data) return false
  if ([body, ...errors].some(part => /rate limit/i.test(part?.message))) return true
  if (errors.length) return false
  throw new Error(`GitHub GraphQL answered without data: ${url}${body?.message ? ` (${body.message})` : ''}`)
}

async function readJson(response, url) {
  try {
    return await response.json()
  } catch (error) {
    // Empty/truncated bodies parse as SyntaxError without a gateway status code.
    // Preserve other body-read failures (e.g. TypeError 'terminated') for existing retry behavior.
    if (error instanceof SyntaxError || /Unexpected end of JSON input/i.test(String(error?.message || ''))) {
      throw invalidJsonResponseError(url, error)
    }
    throw error
  }
}

export async function fetchJson(url, { fetchImpl = fetch, sleep: pause = sleep, timeoutMs = 30_000, ...options } = {}) {
  const github = new URL(url).origin === GITHUB_API
  let transientAttempt = 0
  let rateLimitRetry = 0
  for (;;) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        // Community discovery uses the same retry policy, never GitHub credentials.
        headers: {
          ...(github ? headers : { accept: 'application/json', 'user-agent': USER_AGENT }),
          ...options.headers,
        },
        signal: options.signal || AbortSignal.timeout(timeoutMs),
      })
      if (response.ok) {
        const body = await readJson(response, url)
        if (url !== GITHUB_GRAPHQL || !isGraphqlRateLimit(body, url)) return body
      } else if (response.status !== 403 && response.status !== 429) {
        throw new Error(`${response.status} ${response.statusText}: ${url}`)
      }
      const [status, statusText] = response.ok ? [429, 'GraphQL rate limit'] : [response.status, response.statusText]
      if (rateLimitRetry >= RATE_LIMIT_RETRIES) throw exhaustedRateLimitError(status, statusText, url)
      const wait = rateLimitWaitMs(response, rateLimitRetry)
      if (wait > RATE_LIMIT_MAX_WAIT_MS && !reserveQuotaWait(wait)) {
        throw exhaustedRateLimitError(status, statusText, url,
          ` (the quota resets at ${new Date(Date.now() + wait).toISOString()}, later than this run can wait)`)
      }
      rateLimitRetry += 1
      console.warn(
        `GitHub rate limit (${status}); waiting ${Math.round(wait / 1_000)}s before retry ${rateLimitRetry}/${RATE_LIMIT_RETRIES}: ${url}`,
      )
      await pause(wait)
    } catch (error) {
      if (error?.retryable === false) throw error
      transientAttempt += 1
      if (transientAttempt >= TRANSIENT_ATTEMPTS) throw error
      console.warn(`GitHub request failed; retrying (${transientAttempt}/${TRANSIENT_ATTEMPTS}): ${error.message}`)
      await pause(2_000 * transientAttempt)
    }
  }
}
