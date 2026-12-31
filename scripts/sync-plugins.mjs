import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  buildRepositoryMetadataQuery,
  discoverGitHubRepositories,
  mapGraphqlRepositoryMetadataBatch,
  mapRestRepository,
  REPOSITORY_DISCOVERY_QUERY,
  REPOSITORY_METADATA_BATCH_SIZE,
} from './github-discovery.mjs'
import { listBundleDirectories, validateBundleManifest } from '../assets/bundle-manifest.js'
import { validateBundlePatch } from '../assets/bundle-patch.js'
import { hasDshCandidateContext } from '../assets/candidate-relevance.js'
import { parseInstallCommand } from '../assets/install-command.js'
import {
  applyGovernance,
  bundleDirectoryFromUrl,
  hasPublishableGithubIdentity,
  mergeRegistryCategories,
  mergePlugins,
  normalizeCurated,
  normalizeDiscovered,
  parseGithubRepositoryUrl,
  repoKey,
  repositoryKey,
  toPublicPlugin,
  validateHealth,
  verificationCacheKey,
} from './registry-core.mjs'
import { normalizeDiscoveredChild, recoverDiscoveredChildren } from './discovered-child.mjs'
import { validateRegistry } from './validate-registry.mjs'

const CURATED_SOURCE = resolve('sources/curated.json')
const COMMUNITY_SOURCE = 'https://awesome-dsh-plugin.com/plugins.json'
const GITHUB_API = 'https://api.github.com'
const OUTPUT = resolve(process.env.DSH_REGISTRY_OUTPUT || 'public/data/plugins.json')
const AUDIT_OUTPUT = resolve(process.env.DSH_REGISTRY_AUDIT_OUTPUT || 'public/data/registry-audit.json')
const VERSION_OUTPUT = resolve(process.env.DSH_REGISTRY_VERSION_OUTPUT || 'public/data/version.json')
const BLOCKLIST = resolve('sources/blocklist.json')
const OVERRIDES = resolve('sources/overrides.json')
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
const USER_AGENT = 'harness-registry-sync'
const MAX_UNAUTHENTICATED_CANDIDATES = 100
// v2 snapshots may already contain root evidence under a moved child URL.
// Revalidate those snapshots even when there has not been another repository push.
const MANIFEST_VALIDATION_VERSION = 3

const headers = {
  accept: 'application/vnd.github+json',
  'user-agent': USER_AGENT,
  'x-github-api-version': '2022-11-28',
  ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
}

function sleep(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

const TRANSIENT_ATTEMPTS = 3
const RATE_LIMIT_RETRIES = 5
const RATE_LIMIT_BASE_WAIT_MS = 5_000
const RATE_LIMIT_MIN_WAIT_MS = 1_000
const RATE_LIMIT_MAX_WAIT_MS = 120_000

function invalidJsonResponseError(url, cause) {
  // Gateway hiccups often return HTTP 200 with an empty/truncated body. response.json()
  // then throws SyntaxError without a 502/503/504 code, which blocks discovery window splits.
  const error = new Error(`502 Bad Gateway: empty or invalid JSON response from ${url}`)
  error.cause = cause
  return error
}

function exhaustedRateLimitError(status, statusText, url) {
  // The rate-limit budget is already spent, so the transient retry path must not spend
  // further requests on this error.
  const error = new Error(`${status} ${statusText}: ${url}`)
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
    return clamp(reset * 1_000 - Date.now() + 1_000)
  }
  return clamp(RATE_LIMIT_BASE_WAIT_MS * 2 ** retry)
}

export async function fetchJson(url, options = {}) {
  let transientAttempt = 0
  let rateLimitRetry = 0
  for (;;) {
    try {
      const response = await fetch(url, {
        ...options,
        // Community discovery uses the same retry policy, never GitHub credentials.
        headers: {
          ...(new URL(url).origin === GITHUB_API ? headers : { accept: 'application/json', 'user-agent': USER_AGENT }),
          ...options.headers,
        },
        signal: options.signal || AbortSignal.timeout(30_000),
      })
      if (response.ok) {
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
      if (response.status === 403 || response.status === 429) {
        if (rateLimitRetry >= RATE_LIMIT_RETRIES) {
          throw exhaustedRateLimitError(response.status, response.statusText, url)
        }
        const wait = rateLimitWaitMs(response, rateLimitRetry)
        rateLimitRetry += 1
        console.warn(
          `GitHub rate limit (${response.status}); waiting ${Math.round(wait / 1_000)}s before retry ${rateLimitRetry}/${RATE_LIMIT_RETRIES}: ${url}`,
        )
        await sleep(wait)
        continue
      }
      throw new Error(`${response.status} ${response.statusText}: ${url}`)
    } catch (error) {
      if (error?.retryable === false) throw error
      transientAttempt += 1
      if (transientAttempt >= TRANSIENT_ATTEMPTS) throw error
      console.warn(`GitHub request failed; retrying (${transientAttempt}/${TRANSIENT_ATTEMPTS}): ${error.message}`)
      await sleep(2_000 * transientAttempt)
    }
  }
}

export async function loadPrevious() {
  try {
    return JSON.parse(await readFile(OUTPUT, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    // 损坏的上次快照不能静默当作"没有基线"：那会绕过 health gate 覆盖发布数据。
    throw new Error(`Previous registry snapshot at ${OUTPUT} is unreadable; refusing to sync without a health baseline: ${error.message}`)
  }
}

async function loadPreviousAudit() {
  try {
    return JSON.parse(await readFile(AUDIT_OUTPUT, 'utf8'))
  } catch {
    return null
  }
}

async function loadConfig(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function loadCurated() {
  const curated = JSON.parse(await readFile(CURATED_SOURCE, 'utf8'))
  if (!Array.isArray(curated.plugins)) {
    throw new Error(`Vendored curated source must provide a plugins array: ${CURATED_SOURCE}`)
  }
  return curated
}

export function communityRepositoryCandidates(document) {
  if (!document || !Array.isArray(document.plugins)
    || !Number.isInteger(document.count) || document.count !== document.plugins.length
    || typeof document.updated !== 'string' || !Number.isFinite(Date.parse(document.updated))
    || document.plugins.some(plugin => !plugin || typeof plugin !== 'object' || Array.isArray(plugin) || typeof plugin.url !== 'string')) {
    throw new Error('Community discovery response is incomplete or unknown; refusing to publish a partial snapshot.')
  }
  return repositoryIdentities(document.plugins)
}

function repositoryIdentities(plugins) {
  const repositories = new Map()
  for (const plugin of plugins) {
    if (plugin.private === true || plugin.isPrivate === true) continue
    const repo = parseGithubRepositoryUrl(plugin.url)
    if (!repo) continue
    // The URL supplies identity only. No upstream description, trust, install
    // command, or manifest assertion bypasses the ordinary GitHub validation.
    const fullName = `${repo.owner}/${repo.repository}`
    repositories.set(fullName.toLowerCase(), { full_name: fullName })
  }
  return [...repositories.values()]
}

const graphqlRequests = { total: 0, partial: 0 }
// Warn well before the limit so a slow climb is visible while syncs still succeed.
const PARTIAL_WARNING_SHARE = 0.6

// A deleted, renamed, or private repository answers with a definitive NOT_FOUND
// on its own alias. The upstream lists keep such entries for months, so their
// number only grows; they are absent rows, not incomplete data.
function isMissingRepositoryError(error, data) {
  return error?.type === 'NOT_FOUND' && error.path?.length === 1 && data?.[error.path[0]] === null
}

async function githubGraphql(query, variables, options = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetchJson(`${GITHUB_API}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    if (!response.errors?.length) {
      graphqlRequests.total += 1
      return response
    }
    const message = response.errors.map(error => error.message).join('; ')
    if (options.allowPartial && response.data) {
      graphqlRequests.total += 1
      if (response.errors.every(error => isMissingRepositoryError(error, response.data))) {
        console.warn(`GitHub GraphQL could not resolve ${response.errors.length} missing repositories: ${message}`)
        return response
      }
      graphqlRequests.partial += 1
      console.warn(`GitHub GraphQL returned partial data: ${message}`)
      return response
    }
    if (attempt === 2) throw new Error(`GitHub GraphQL failed: ${message}`)
    console.warn(`GitHub GraphQL warning; retrying (${attempt + 1}/3): ${message}`)
    await sleep(2_000 * (attempt + 1))
  }
  throw new Error('GitHub GraphQL failed without a response.')
}

async function githubSearchPage({ searchQuery, cursor }) {
  // Search only identities; hydrate metadata in direct repository batches afterward.
  const { data } = await githubGraphql(REPOSITORY_DISCOVERY_QUERY, {
    searchQuery, cursor, pageSize: cursor === null ? 1 : 100,
  })
  return {
    repositoryCount: data.search.repositoryCount,
    repositories: data.search.nodes.filter(Boolean).map(repository => ({ full_name: repository.nameWithOwner })),
    pageInfo: data.search.pageInfo,
    rateLimit: data.rateLimit,
  }
}

async function loadRepositoryMetadata(repositoryKeys) {
  const batches = []
  for (let offset = 0; offset < repositoryKeys.length; offset += REPOSITORY_METADATA_BATCH_SIZE) {
    batches.push(repositoryKeys.slice(offset, offset + REPOSITORY_METADATA_BATCH_SIZE))
  }
  const metadata = new Map()
  let nextBatch = 0

  async function worker() {
    while (nextBatch < batches.length) {
      const batch = batches[nextBatch]
      nextBatch += 1
      try {
        // Topic search and a public community list are not proof of repository
        // visibility when the token can also read private repositories.
        const { data } = await githubGraphql(buildRepositoryMetadataQuery(batch), {}, { allowPartial: true })
        for (const [key, value] of mapGraphqlRepositoryMetadataBatch(data, batch)) metadata.set(key, value)
      } catch (error) {
        nextBatch = batches.length
        throw error
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, () => worker()))
  return metadata
}

async function discoverRepositories() {
  if (!TOKEN) {
    console.warn('No GitHub token found; syncing the 100 most recently updated candidates only.')
    const params = new URLSearchParams({ q: 'topic:dsh-plugin', sort: 'updated', order: 'desc', per_page: String(MAX_UNAUTHENTICATED_CANDIDATES) })
    return (await fetchJson(`${GITHUB_API}/search/repositories?${params}`)).items.map(mapRestRepository)
  }
  console.log('Starting complete GitHub topic discovery with GraphQL pagination.')
  return discoverGitHubRepositories({
    searchPage: githubSearchPage,
    onProgress(progress) {
      const remaining = progress.rateLimit?.remaining ?? '?'
      if (progress.type === 'window') {
        console.log(`Discovery window ${progress.range}: ${progress.totalCount} repositories (depth ${progress.depth}, rate limit ${remaining} remaining).`)
      } else if (progress.type === 'page') {
        console.log(`Discovery page ${progress.page}: ${progress.fetched}/${progress.totalCount} for ${progress.range} (rate limit ${remaining} remaining).`)
      } else if (progress.type === 'resplit') {
        console.warn(`Discovery window ${progress.range} returned ${progress.fetched}/${progress.totalCount} unique repositories; splitting further.`)
      } else if (progress.type === 'retry-split') {
        console.warn(`Discovery children for ${progress.range} returned ${progress.fetched}/${progress.totalCount} unique repositories; retrying child windows (${progress.remainingReconciliationRetries} reconciliation retries left).`)
      } else if (progress.type === 'error-split') {
        console.warn(`Discovery window ${progress.range} failed with ${progress.error}; splitting further (${progress.remainingErrorSplits} recovery splits left).`)
      } else {
        console.warn(`Discovery index drift for ${progress.range}: fetched ${progress.fetched}, initially reported ${progress.totalCount}; accepting within tolerance ${progress.allowedDrift}.`)
      }
    },
  })
}

function githubFullName(plugin) {
  const match = String(plugin?.url || '').match(/^https:\/\/github\.com\/([^/]+)\/([^/?#]+)/)
  return match ? `${match[1]}/${match[2]}` : String(plugin?.id || '').split('#')[0]
}

function targetKey(fullName, directory = '') {
  return verificationCacheKey(fullName, directory)
}

function packageExpression(directory = '') {
  return directory ? `HEAD:${directory}/package.json` : 'HEAD:package.json'
}

function patchExpression(patch, directory = '') {
  const file = String(patch || '').replace(/^\.\//, '')
  return directory ? `HEAD:${directory}/${file}` : `HEAD:${file}`
}

async function loadPackageManifests(targets) {
  if (!TOKEN || targets.length === 0) return { manifests: new Map(), headCommits: new Map() }
  const manifests = new Map()
  const headCommits = new Map()
  const batchSize = 40
  const batches = []
  for (let offset = 0; offset < targets.length; offset += batchSize) batches.push(targets.slice(offset, offset + batchSize))
  let nextBatch = 0
  let completed = 0

  async function worker() {
    while (nextBatch < batches.length) {
      const batch = batches[nextBatch]
      nextBatch += 1
      const fields = batch.map((target, index) => {
        const [owner, name] = target.full_name.split('/')
        return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { object(expression: ${JSON.stringify(packageExpression(target.directory))}) { ... on Blob { text } } defaultBranchRef { target { ... on Commit { oid } } } }`
      }).join('\n')
      const { data, errors } = await githubGraphql(`query { ${fields} }`, {}, { allowPartial: true })
      batch.forEach((target, index) => {
        const key = targetKey(target.full_name, target.directory)
        const text = data?.[`r${index}`]?.object?.text
        // An errored null blob is unknown; an unaffected alias can still prove absence.
        const failed = errors?.some(error => !error.path?.length || error.path[0] === `r${index}`)
        if (failed && typeof text !== 'string') return
        manifests.set(key, text || '')
        const oid = data?.[`r${index}`]?.defaultBranchRef?.target?.oid
        if (typeof oid === 'string' && /^[0-9a-f]{40}$/.test(oid)) headCommits.set(key, oid)
      })
      completed += batch.length
      if (completed === batch.length || completed === targets.length || completed % 400 < batchSize) {
        console.log(`Manifest validation: ${completed}/${targets.length}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, () => worker()))
  return { manifests, headCommits }
}

async function loadBundlePatches(candidates) {
  if (!TOKEN || candidates.length === 0) return new Map()
  const results = new Map()
  const targets = candidates.map(candidate => ({
    key: candidate.key,
    patches: candidate.patch.map(patch => ({ ...candidate, patch, status: undefined })),
  }))
  const patches = targets.flatMap(target => target.patches)
  const batchSize = 40
  const batches = []
  for (let offset = 0; offset < patches.length; offset += batchSize) batches.push(patches.slice(offset, offset + batchSize))
  let nextBatch = 0

  async function worker() {
    while (nextBatch < batches.length) {
      const batch = batches[nextBatch]
      nextBatch += 1
      const fields = batch.map((candidate, index) => {
        const [owner, name] = candidate.full_name.split('/')
        return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { object(expression: ${JSON.stringify(patchExpression(candidate.patch, candidate.directory))}) { ... on Blob { text } } }`
      }).join('\n')
      const { data, errors } = await githubGraphql(`query { ${fields} }`, {}, { allowPartial: true })
      batch.forEach((candidate, index) => {
        const text = data?.[`r${index}`]?.object?.text
        const failed = errors?.some(error => !error.path?.length || error.path[0] === `r${index}`)
        if (failed && typeof text !== 'string') return
        if (typeof text !== 'string') {
          candidate.status = false
          return
        }
        const check = validateBundlePatch(text)
        candidate.status = check.valid ? true : 'invalid'
      })
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, () => worker()))
  for (const target of targets) {
    const statuses = target.patches.map(patch => patch.status)
    if (statuses.includes(false)) results.set(target.key, false)
    else if (statuses.includes('invalid')) results.set(target.key, 'invalid')
    else if (!statuses.includes(undefined)) results.set(target.key, true)
  }
  return results
}

async function main() {
  const [previous, previousAudit] = await Promise.all([loadPrevious(), loadPreviousAudit()])
  const [blocklist, overrides] = await Promise.all([loadConfig(BLOCKLIST), loadConfig(OVERRIDES)])
  const curatedRegistry = await loadCurated()
  // Bare community identities require authenticated hydration; the limited
  // unauthenticated mode continues to use only hydrated REST topic results.
  let communityIdentities = []
  if (TOKEN) {
    try {
      communityIdentities = communityRepositoryCandidates(await fetchJson(COMMUNITY_SOURCE))
    } catch (error) {
      if (previous?.stats?.discoveryMode !== 'complete' || !Array.isArray(previous.plugins)) throw error
      const priorRows = [
        ...previous.plugins.filter(plugin => plugin.source === 'discovered'),
        ...(previousAudit?.pendingReview ?? []),
        ...(previousAudit?.quarantined ?? []),
      ]
      communityIdentities = repositoryIdentities(priorRows)
      console.warn(`::warning title=Community discovery unavailable::Rechecking ${communityIdentities.length} prior repository identities through GitHub.`)
    }
  }
  const topicIdentities = await discoverRepositories()
  const topicKeys = new Set(topicIdentities.map(repo => repo.full_name.toLowerCase()))
  const communityKeys = new Set(communityIdentities.map(repo => repo.full_name.toLowerCase()))
  const identities = [...new Map([...communityIdentities, ...topicIdentities].map(repo => [repo.full_name.toLowerCase(), repo])).values()]
  console.log(`Discovery complete: ${topicIdentities.length} topic candidates, ${communityIdentities.length} community candidates, ${identities.length} unique roots.`)
  const repositoryKeys = [...new Set([
    ...identities.map(repo => repo.full_name.toLowerCase()),
    ...curatedRegistry.plugins.map(repositoryKey),
  ])]
  const resolvedRepositories = TOKEN
    ? await loadRepositoryMetadata(repositoryKeys)
    : new Map(identities.map(repo => [repo.full_name.toLowerCase(), repo]))
  const nonPublicKeys = new Set((TOKEN ? repositoryKeys : [...resolvedRepositories.keys()])
    .filter(key => resolvedRepositories.get(key)?.private !== false))
  const hydratedRepositories = new Map([...resolvedRepositories].filter(([, repo]) => repo.private === false))
  const repositories = identities.flatMap(repo => {
    const hydrated = hydratedRepositories.get(repo.full_name.toLowerCase())
    return hydrated ? [hydrated] : []
  })
  console.log(`Repository metadata: ${hydratedRepositories.size}/${repositoryKeys.length} roots resolved.`)
  const withheldCuratedCount = curatedRegistry.plugins.filter(plugin => nonPublicKeys.has(repositoryKey(plugin))).length
  if (withheldCuratedCount) {
    console.warn(`Curated entries withheld from public output: ${withheldCuratedCount}`)
  }
  const uniqueRepositories = [...new Map(repositories.map(repo => [repo.full_name.toLowerCase(), repo])).values()]
    .filter(repo => !repo.archived && !repo.fork)

  const curatedKeys = new Set(curatedRegistry.plugins.map(repositoryKey))
  const newCandidates = uniqueRepositories.filter(repo => !curatedKeys.has(repo.full_name.toLowerCase()))
  const repositoryByKey = new Map(uniqueRepositories.map(repo => [repo.full_name.toLowerCase(), repo]))
  const metadata = new Map([...hydratedRepositories].map(([key, repo]) => [key, {
      stargazerCount: repo.stargazers_count,
      forkCount: repo.forks_count,
      language: repo.language || '',
      license: repo.license || '',
      latestRelease: repo.latest_release ? {
        tag: repo.latest_release.tag || '',
        publishedAt: repo.latest_release.published_at || null,
      } : null,
      pushedAt: repo.pushed_at,
      isArchived: repo.archived,
      repositoryTopics: { nodes: (repo.topics || []).map(name => ({ topic: { name } })) },
      avatarUrl: repo.owner?.avatar_url,
    }]))
  function previousTargetKey(plugin) {
    const directory = bundleDirectoryFromUrl(plugin.url)
    // A qualified listing ID identifies only a basename, not a verified directory.
    if (!directory && String(plugin.id).includes('#')) return null
    return targetKey(repositoryKey(plugin), directory)
  }
  const manifestCache = new Map()
  for (const plugin of previous?.plugins || []) {
    const key = previousTargetKey(plugin)
    if (!key) continue
    const cached = {
      pushedAt: plugin.pushedAt,
      shapeValid: plugin.verification?.manifest === 'shape_validated',
      patchStatus: plugin.verification?.patch,
      verifiedCommit: typeof plugin.verifiedCommit === 'string' ? plugin.verifiedCommit : undefined,
      profile: plugin.profile,
      packageName: plugin.packageName,
    }
    manifestCache.set(key, cached)
  }
  for (const plugin of previousAudit?.pendingReview || []) {
    const key = previousTargetKey(plugin)
    if (!key) continue
    const patchMissing = String(plugin.reason || '').startsWith('dsh.bundle.patch does not resolve')
    const patchInvalid = String(plugin.reason || '').startsWith('dsh.bundle.patch is not a valid')
    manifestCache.set(key, {
      pushedAt: plugin.pushedAt,
      shapeValid: patchMissing || patchInvalid,
      patchStatus: patchMissing ? 'missing' : (patchInvalid ? 'invalid' : undefined),
    })
  }

  function pushedAtFor(fullName) {
    return metadata.get(String(fullName).toLowerCase())?.pushedAt
      || repositoryByKey.get(String(fullName).toLowerCase())?.pushed_at
      || null
  }

  const rootTargets = uniqueRepositories.map(repo => ({ full_name: repo.full_name, directory: '' }))
  const curatedTargets = curatedRegistry.plugins.filter(plugin => !nonPublicKeys.has(repositoryKey(plugin))).map(plugin => ({
    full_name: githubFullName(plugin),
    directory: bundleDirectoryFromUrl(plugin.url),
  }))
  const initialTargetMap = new Map([...rootTargets, ...curatedTargets].map(target => [targetKey(target.full_name, target.directory), target]))
  const initialTargets = [...initialTargetMap.values()]
  const previousValidationVersion = previous?.stats?.manifestValidationVersion ?? 0
  const manifestCacheCompatible = previousValidationVersion === MANIFEST_VALIDATION_VERSION
  if (!manifestCacheCompatible) {
    console.log(`Manifest cache: invalidating cached shape evidence (validation version ${previousValidationVersion} → ${MANIFEST_VALIDATION_VERSION}).`)
  }
  const targetsToValidate = initialTargets.filter(target => {
    if (!manifestCacheCompatible) return true
    // Root manifests also discover dsh.bundles, which the verification cache does not store.
    // Re-read them so an unchecked child bundle can recover without a repository push.
    if (!target.directory) return true
    const cached = manifestCache.get(targetKey(target.full_name, target.directory))
    const pushedAt = pushedAtFor(target.full_name)
    return cached?.pushedAt !== pushedAt || !cached?.shapeValid || cached.patchStatus !== 'exists'
  })
  console.log(`Manifest cache: ${initialTargets.length - targetsToValidate.length} unchanged, ${targetsToValidate.length} to validate.`)
  const { manifests, headCommits } = await loadPackageManifests(targetsToValidate)

  const extraTargets = []
  for (const repo of uniqueRepositories) {
    const rootText = manifests.get(targetKey(repo.full_name, ''))
    if (!rootText) continue
    for (const directory of listBundleDirectories(rootText)) {
      const key = targetKey(repo.full_name, directory)
      if (initialTargetMap.has(key) || extraTargets.some(target => targetKey(target.full_name, target.directory) === key)) continue
      extraTargets.push({ full_name: repo.full_name, directory })
    }
  }
  if (extraTargets.length) {
    const extra = await loadPackageManifests(extraTargets)
    for (const [key, value] of extra.manifests) manifests.set(key, value)
    for (const [key, value] of extra.headCommits) headCommits.set(key, value)
  }

  const allTargets = [...initialTargets, ...extraTargets]
  const fetchedKeys = new Set([...manifests.keys()])
  const bundleCandidates = allTargets.flatMap(target => {
    const key = targetKey(target.full_name, target.directory)
    if (!fetchedKeys.has(key)) return []
    const check = validateBundleManifest(manifests.get(key))
    return check.valid ? [{ ...target, key, patch: check.patch, packageName: check.packageName, profile: check.profile }] : []
  })
  const bundlePatches = await loadBundlePatches(bundleCandidates)
  const bundleMeta = new Map(bundleCandidates.map(candidate => [candidate.key, candidate]))

  const partialRatio = graphqlRequests.total ? graphqlRequests.partial / graphqlRequests.total : 0
  const maxPartialRatio = Number(process.env.DSH_MAX_PARTIAL_RATIO ?? 0.05)
  if (partialRatio > maxPartialRatio) {
    throw new Error(`GitHub GraphQL returned partial data for ${graphqlRequests.partial}/${graphqlRequests.total} requests (limit ${maxPartialRatio}); refusing to publish a partially validated snapshot.`)
  }
  if (partialRatio > maxPartialRatio * PARTIAL_WARNING_SHARE) {
    console.warn(`::warning title=GitHub GraphQL partial data::${graphqlRequests.partial}/${graphqlRequests.total} requests returned partial data; syncs stop publishing above ${maxPartialRatio}.`)
  }

  function targetVerification(fullName, directory = '') {
    const key = targetKey(fullName, directory)
    const cached = manifestCache.get(key)
    const pushedAt = pushedAtFor(fullName)
    const fetched = fetchedKeys.has(key)
    const check = fetched ? validateBundleManifest(manifests.get(key)) : null
    const unchecked = !fetched || (check.valid && !bundlePatches.has(key))
    const unchanged = manifestCacheCompatible && unchecked && cached?.pushedAt === pushedAt && cached.shapeValid && cached.patchStatus === 'exists'
    if (unchanged) {
      return {
        checked: true,
        manifestShapeValid: cached.shapeValid,
        patchExists: cached.patchStatus === 'exists' ? true : (cached.patchStatus === 'missing' ? false : (cached.patchStatus === 'invalid' ? 'invalid' : null)),
        verifiedCommit: cached.verifiedCommit,
        profile: cached.profile,
        packageName: cached.packageName,
      }
    }
    if (unchecked) {
      return { checked: false, manifestShapeValid: false, patchExists: null, verifiedCommit: cached?.verifiedCommit }
    }
    const meta = bundleMeta.get(key)
    return {
      checked: true,
      manifestShapeValid: check.valid,
      patchExists: check.valid ? (bundlePatches.has(key) ? bundlePatches.get(key) : null) : null,
      verifiedCommit: headCommits.get(key),
      profile: check.profile || meta?.profile,
      packageName: check.packageName || meta?.packageName,
    }
  }

  // Private/unknown-visibility curated rows must not leak through the public
  // pending audit either. Keep their manually maintained source entries intact.
  const curated = curatedRegistry.plugins.filter(plugin => !nonPublicKeys.has(repositoryKey(plugin))).map(plugin => {
    const key = repositoryKey(plugin)
    const directory = bundleDirectoryFromUrl(plugin.url)
    const evidence = TOKEN
      ? targetVerification(githubFullName(plugin), directory)
      : { checked: false }
    const normalized = normalizeCurated(plugin, metadata.get(key), evidence)
    if (TOKEN && !hydratedRepositories.has(key)) normalized.listingEligible = false
    return normalized
  })
  const extraByRepository = Map.groupBy(extraTargets, target => target.full_name.toLowerCase())
  const directoriesByRepository = Map.groupBy(allTargets.filter(target => target.directory), target => target.full_name.toLowerCase())
  const discoveredRoots = newCandidates.flatMap(repo => {
    const evidence = targetVerification(repo.full_name)
    const root = !TOKEN || evidence.checked ? [normalizeDiscovered(repo, evidence.manifestShapeValid, evidence.patchExists, evidence.verifiedCommit, {
      profile: evidence.profile,
      packageName: evidence.packageName,
    })] : []
    const targets = extraByRepository.get(repo.full_name.toLowerCase()) || []
    const siblings = (directoriesByRepository.get(repo.full_name.toLowerCase()) || []).map(target => target.directory)
    const extras = targets
      .flatMap(target => {
        const extra = targetVerification(target.full_name, target.directory)
        if (!extra.checked) return []
        const child = normalizeDiscoveredChild(repo, target.directory, extra, siblings)
        return child ? [child] : []
      })
    return [...root, ...extras]
  })
  // The snapshot stores child IDs, but not the directory declarations in the root manifest.
  // Preserve prior positive children only when that declaration could not be checked.
  const cachedChildren = TOKEN && manifestCacheCompatible ? newCandidates.flatMap(repo => {
    if (manifests.has(targetKey(repo.full_name))) return []
    return recoverDiscoveredChildren(repo, (previous?.plugins || []).filter(plugin => (
      plugin.source === 'discovered' && String(plugin.id).includes('#')
      && repositoryKey(plugin) === repo.full_name.toLowerCase()
      && plugin.pushedAt === pushedAtFor(repo.full_name)
      && plugin.verification?.manifest === 'shape_validated' && plugin.verification?.patch === 'exists'
    )))
  }) : []
  const normalizedCandidates = [...discoveredRoots, ...cachedChildren]
  const blocked = new Map((blocklist.repositories || []).map(entry => [String(entry.repo).toLowerCase(), entry]))
  const candidateQuarantined = normalizedCandidates.flatMap(plugin => {
    const block = blocked.get(repoKey(plugin.owner, plugin.name))
    if (block) return [{
      id: plugin.id,
      url: plugin.url,
      trustLevel: 'quarantined',
      reason: block.reason || 'Blocked by registry maintainers',
    }]
    if (!plugin.listingEligible && !hasDshCandidateContext(plugin)) return [{
      id: plugin.id,
      url: plugin.url,
      trustLevel: 'quarantined',
      reason: 'Only the dsh-plugin discovery topic was present; no additional DSH relevance signal was found',
    }]
    return []
  })
  const eligibleCandidates = normalizedCandidates.filter(plugin => {
    return !blocked.has(repoKey(plugin.owner, plugin.name)) && (plugin.listingEligible || hasDshCandidateContext(plugin))
  })
  // Keep the curated root Git target when the moved repository has the same
  // verified commit. npm rows and unverified aliases cannot replace it.
  const curatedGitAliases = new Map()
  for (const plugin of curated) {
    if (!plugin.listingEligible || plugin.profile !== 'web' || !plugin.verifiedCommit || bundleDirectoryFromUrl(plugin.url)) continue
    const key = repositoryKey(plugin)
    const canonical = hydratedRepositories.get(key)?.full_name.toLowerCase()
    const installRoot = parseInstallCommand(plugin.install)?.spec.split('#')[0].toLowerCase()
    if (canonical && canonical !== key && installRoot === `github:${key}`) curatedGitAliases.set(canonical, plugin.verifiedCommit)
  }
  const discovered = eligibleCandidates.filter(plugin => {
    const curatedCommit = curatedGitAliases.get(plugin.id.toLowerCase())
    return plugin.listingEligible && (!curatedCommit || plugin.profile !== 'web' || plugin.verifiedCommit !== curatedCommit)
  })
  function pendingReason(plugin) {
    if (TOKEN && plugin.source === 'curated' && !hydratedRepositories.has(repositoryKey(plugin))) {
      return 'Repository metadata could not be resolved from GitHub'
    }
    if (plugin.verification.patch === 'missing') return 'dsh.bundle.patch does not resolve to a file at repository HEAD'
    if (plugin.verification.patch === 'invalid') return 'dsh.bundle.patch is not a top-level YAML array'
    return 'package.json does not declare a valid dsh.bundle object'
  }
  const pendingReview = [
    ...eligibleCandidates.filter(plugin => !plugin.listingEligible),
    ...curated.filter(plugin => !plugin.listingEligible),
  ].map(plugin => ({
    id: plugin.id,
    name: plugin.name,
    owner: plugin.owner,
    url: plugin.url,
    description: plugin.description,
    category: plugin.category,
    trustLevel: 'pending_review',
    reason: pendingReason(plugin),
    stars: plugin.stars,
    forks: plugin.forks,
    language: plugin.language,
    pushedAt: plugin.pushedAt,
    topics: plugin.topics,
    icon: plugin.icon,
  }))
  const unpublishable = [...curated, ...discovered].filter(plugin => (
    plugin.listingEligible && !plugin.archived && !hasPublishableGithubIdentity(plugin)
  ))
  if (unpublishable.length) {
    console.warn(`Skipping ${unpublishable.length} installable plugins with an unpublishable GitHub identity: ${unpublishable.map(plugin => plugin.id || plugin.url || '(missing)').join(', ')}`)
  }
  const governed = applyGovernance(mergePlugins(curated, discovered), blocklist, overrides)
  const plugins = governed.plugins.map(toPublicPlugin)
  const quarantined = [...new Map([...candidateQuarantined, ...governed.quarantined].map(plugin => [plugin.id.toLowerCase(), plugin])).values()]
  const publishedCurated = plugins.filter(plugin => plugin.source === 'curated').length
  const publishedDiscovered = plugins.filter(plugin => plugin.source === 'discovered').length
  const blockedRepos = new Map((blocklist.repositories || []).map(entry => [String(entry.repo).toLowerCase(), entry]))
  const curatedSource = curatedRegistry.plugins.filter(plugin => !blockedRepos.has(repositoryKey(plugin))).length

  const document = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    categories: mergeRegistryCategories(curatedRegistry.categories),
    stats: {
      topicCandidates: uniqueRepositories.filter(repo => topicKeys.has(repo.full_name.toLowerCase())).length,
      communityCandidates: uniqueRepositories.filter(repo => communityKeys.has(repo.full_name.toLowerCase())).length,
      curated: publishedCurated,
      curatedSource,
      automaticallyDiscovered: publishedDiscovered,
      patchFilesConfirmed: plugins.filter(plugin => plugin.verification.patch === 'exists').length,
      published: plugins.length,
      manifestRejected: pendingReview.filter(plugin => !String(plugin.reason).startsWith('dsh.bundle.patch')).length,
      patchRejected: pendingReview.filter(plugin => String(plugin.reason).startsWith('dsh.bundle.patch')).length,
      pendingReview: pendingReview.length,
      quarantined: quarantined.length,
      discoveryMode: TOKEN ? 'complete' : 'recent',
      manifestValidationVersion: MANIFEST_VALIDATION_VERSION,
      ...(process.env.DSH_SYNC_ALLOW_UNSAFE === '1' ? { healthGateOverridden: true } : {}),
    },
    sources: {
      curated: 'sources/curated.json',
      discovery: 'https://github.com/topics/dsh-plugin',
      ...(TOKEN ? { community: COMMUNITY_SOURCE } : {}),
    },
    plugins,
  }

  const contract = validateRegistry(document)
  if (contract.errors.length) throw new Error(`Registry contract failed:\n- ${contract.errors.join('\n- ')}`)
  const healthErrors = validateHealth(document, previous)
  if (healthErrors.length) throw new Error(`Registry health gate blocked this snapshot:\n- ${healthErrors.join('\n- ')}\nSet DSH_SYNC_ALLOW_UNSAFE=1 only for an intentional reset.`)

  const audit = {
    schemaVersion: 1,
    generatedAt: document.generatedAt,
    stats: {
      pendingReview: pendingReview.length,
      quarantined: quarantined.length,
    },
    pendingReview,
    quarantined,
  }

  await mkdir(dirname(OUTPUT), { recursive: true })
  await mkdir(dirname(AUDIT_OUTPUT), { recursive: true })
  await writeFile(OUTPUT, `${JSON.stringify(document, null, 2)}\n`)
  await writeFile(AUDIT_OUTPUT, `${JSON.stringify(audit, null, 2)}\n`)
  // 极小的版本戳：浏览器用它做新鲜度门控，避免每次导航都重新拉取并解析整份快照。
  await writeFile(VERSION_OUTPUT, `${JSON.stringify({ schemaVersion: 1, generatedAt: document.generatedAt })}\n`)
  console.log(`Registry synced: ${plugins.length} published (${publishedCurated} curated + ${publishedDiscovered} manifest verified), ${pendingReview.length} pending review, ${quarantined.length} quarantined, ${contract.warnings.length} description warnings.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
