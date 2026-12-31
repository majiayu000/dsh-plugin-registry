import semver from 'semver'
import { parseInstallCommand } from '../assets/install-command.js'

const NPM_REGISTRY = 'https://registry.npmjs.org'
export const HARNESS_PACKAGE = '@deepseek-ai/dsh'
export const NPM_STATUSES = ['published', 'missing', 'deprecated']

const CONCURRENCY = 8
const ATTEMPTS = 2
const REQUEST_TIMEOUT_MS = 15_000
// npm is a side check: an outage may cost the sync this long and never more.
const TOTAL_BUDGET_MS = 180_000
const MAX_CONSECUTIVE_FAILURES = 10

const NPM_SPEC = /^((?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*)(?:@([^\s@/:#]+))?$/i

/** Split `name`, `name@1.2.3`, `name@tag`, or `name@^1` from an install spec; null for Git, URL, and file specs. */
export function parseNpmSpec(spec) {
  const match = NPM_SPEC.exec(String(spec || ''))
  return match ? { name: match[1], ...(match[2] ? { selector: match[2] } : {}) } : null
}

export function npmSpecOf(plugin) {
  return parseNpmSpec(parseInstallCommand(plugin?.install)?.spec)
}

/** The version an install command resolves to, as npm selects it: a dist-tag, an exact version, or a range. */
export function npmStatusFrom(packument, selector = 'latest') {
  const versions = packument.versions || {}
  const tags = packument['dist-tags'] || {}
  const version = Object.hasOwn(tags, selector) ? tags[selector]
    : semver.valid(selector) || semver.maxSatisfying(Object.keys(versions), selector)
  if (!version || !Object.hasOwn(versions, version)) return { status: 'missing' }
  return { status: versions[version].deprecated ? 'deprecated' : 'published', version }
}

async function getJson(url, { fetchImpl, signal, accept = 'application/json' }) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const response = await fetchImpl(url, {
    headers: { accept, 'user-agent': 'harness-registry-sync' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (response.status === 404) return { missing: true }
  if (!response.ok) throw new Error(`npm registry HTTP ${response.status}`)
  return { body: await response.json() }
}

/** Return the package document, null when npm says the package does not exist, or throw when the answer is unknown. */
async function loadPackument(name, options) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { missing, body } = await getJson(`${NPM_REGISTRY}/${name.replace('/', '%2f')}`, {
        ...options, accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8',
      })
      if (missing) return null
      // A withdrawn package still answers 200 with its name and no versions.
      if (body?.name !== name) throw new Error('npm registry returned an unexpected document')
      return body
    } catch (error) {
      if (attempt >= ATTEMPTS || options.signal?.aborted) throw error
    }
  }
}

/**
 * Add `npm: { status, version? }` to every plugin installed from npm. When npm gives
 * no usable answer the plugin keeps the status of the previous snapshot, as long as
 * its install command still names the same package.
 */
export async function withNpmStatus(plugins, { previous, fetchImpl = fetch, budgetMs = TOTAL_BUDGET_MS } = {}) {
  const specs = new Map()
  for (const plugin of plugins) {
    const spec = npmSpecOf(plugin)
    if (spec) specs.set(plugin, spec)
  }
  const previousById = new Map((previous?.plugins || []).map(plugin => [String(plugin.id).toLowerCase(), plugin]))
  const earlier = plugin => {
    const row = previousById.get(String(plugin.id).toLowerCase())
    const spec = npmSpecOf(row)
    const { name, selector } = specs.get(plugin)
    return spec?.name === name && spec.selector === selector ? row.npm : undefined
  }

  const names = [...new Set([...specs.values()].map(spec => spec.name))]
  const packuments = new Map()
  const signal = AbortSignal.timeout(budgetMs)
  let next = 0
  let consecutiveFailures = 0
  async function worker() {
    while (next < names.length && !signal.aborted && consecutiveFailures < MAX_CONSECUTIVE_FAILURES) {
      const name = names[next]
      next += 1
      try {
        packuments.set(name, await loadPackument(name, { fetchImpl, signal }))
        consecutiveFailures = 0
      } catch {
        consecutiveFailures += 1
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, names.length) }, worker))

  const results = new Map()
  for (const [plugin, { name, selector }] of specs) {
    if (!packuments.has(name)) continue
    const packument = packuments.get(name)
    results.set(plugin, packument ? npmStatusFrom(packument, selector) : { status: 'missing' })
  }
  // Packages disappear one at a time. Many at once is a registry fault, not news.
  const newlyMissing = [...results].filter(([plugin, npm]) => npm.status === 'missing' && earlier(plugin)?.status !== 'missing')
  if (newlyMissing.length > Math.max(5, specs.size * 0.1)) {
    for (const [plugin] of newlyMissing) results.delete(plugin)
  }

  const annotated = plugins.map(plugin => {
    if (!specs.has(plugin)) return plugin
    const npm = results.get(plugin) || earlier(plugin)
    return npm ? { ...plugin, npm } : plugin
  })
  const withStatus = status => annotated.filter(plugin => plugin.npm?.status === status).map(plugin => plugin.id)
  return {
    plugins: annotated,
    stats: { packages: specs.size, unanswered: specs.size - results.size, missing: withStatus('missing'), deprecated: withStatus('deprecated') },
  }
}

/** The newest published DSH release, or the previous snapshot's record when npm cannot tell. */
export async function harnessRelease({ previous, checkedAt, fetchImpl = fetch } = {}) {
  try {
    const { body } = await getJson(`${NPM_REGISTRY}/-/package/${HARNESS_PACKAGE.replace('/', '%2f')}/dist-tags`, { fetchImpl })
    if (semver.valid(body?.latest) !== body?.latest || !body?.latest) throw new Error('npm registry returned no latest version')
    return { version: body.latest, checkedAt }
  } catch (error) {
    console.warn(`::warning title=DSH version unavailable::${error.message}; keeping ${previous?.harness?.version || 'no version'}.`)
    return previous?.harness
  }
}

/** Run both npm checks for the sync. Nothing here can stop it. */
export async function checkNpm(plugins, { previous, checkedAt, fetchImpl = fetch, budgetMs } = {}) {
  const [harness, npm] = await Promise.all([
    harnessRelease({ previous, checkedAt, fetchImpl }),
    withNpmStatus(plugins, { previous, fetchImpl, budgetMs }),
  ])
  const { packages, unanswered, missing, deprecated } = npm.stats
  console.log(`npm packages: ${packages - unanswered}/${packages} checked, ${missing.length} missing, ${deprecated.length} deprecated; latest DSH ${harness?.version || 'unknown'}.`)
  if (missing.length || deprecated.length) {
    console.warn(`::warning title=npm install commands need review::missing: ${missing.join(', ') || 'none'}; deprecated: ${deprecated.join(', ') || 'none'}. Correct them in sources/.`)
  }
  return { plugins: npm.plugins, harness }
}
