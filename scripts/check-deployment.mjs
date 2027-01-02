import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pluginRoute } from '../assets/plugin-route.js'
import { readPublishedSnapshot } from './blocklist.mjs'

const SITE_URL = 'https://plugin.dshdesk.com/'
// A deployment usually spreads within seconds; two minutes without it is worth a warning.
const BUILD_ROUNDS = 9
const PAGE_ROUNDS = 3
const ROUND_WAIT_MS = 15_000
const REQUEST_TIMEOUT_MS = 30_000

/** Fetch a plugin page; `rendered` is false for the bare template of public/_redirects. */
async function pluginPage(get, path) {
  const response = await get(path)
  const html = await response.text()
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]
  if (canonical ? new URL(canonical).pathname !== path : !html.includes('</html>')) throw new Error(`${path} did not return that plugin's page`)
  return { rendered: Boolean(canonical), cacheControl: response.headers.get('cache-control') || '' }
}

/** Each check throws for a broken site and returns text for a state worth a warning. */
const CHECKS = {
  async home({ get, expected }) {
    const html = await (await get('/')).text()
    const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    if (!script || !html.includes('</html>')) throw new Error('the homepage has no application script')
    if (!html.includes(expected.browseFile)) throw new Error(`the homepage does not name ${expected.browseFile} of this build`)
    const type = (await get(script)).headers.get('content-type') || ''
    if (!type.includes('javascript')) throw new Error(`${script} is served as ${type || 'an unknown type'}`)
  },
  async 'static page'({ get, expected }) {
    const { rendered, cacheControl } = await pluginPage(get, expected.staticPath)
    if (!rendered) throw new Error(`${expected.staticPath} is the bare template instead of the page this build wrote`)
    // Only the Function sets a lifetime (functions/lib/plugin-detail.js).
    if (/max-age=[1-9]/.test(cacheControl)) return `${expected.staticPath} came from the Function although _routes.json excludes it, so static pages save no quota`
  },
  async 'function page'({ get, expected, live }) {
    live.functions = (await pluginPage(get, expected.functionPath)).rendered
    if (!live.functions) return `Functions are not running (the daily quota is probably spent): ${expected.functionPath} is the bare template. Until they run again, about half of the plugin pages load their text by script, and /data/plugins.json and the submission form do not work`
  },
  async index({ get, expected, live }) {
    if (expected.indexNeedsFunction && live.functions === false) return 'not checked, because plugin-index.json needs Functions'
    const index = await (await get('/data/plugin-index.json')).json()
    if (index?.format !== 1 || !Array.isArray(index.plugins)) throw new Error('plugin-index.json is not a plugin index')
    if (index.plugins.length !== expected.indexed) throw new Error(`plugin-index.json lists ${index.plugins.length} plugins instead of ${expected.indexed}`)
  },
}

/**
 * Read the live site after a deployment. It only reports: a failure never deploys again.
 * Other pages are judged only once the new build answers; before that they show the previous one.
 */
export async function checkDeployment({ site = SITE_URL, expected, fetchImpl = fetch, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  async function get(path) {
    const response = await fetchImpl(new URL(path, site), {
      headers: { 'user-agent': 'dsh-plugin-registry-deploy-check', 'cache-control': 'no-cache' },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.headers.get('cf-mitigated')) throw Object.assign(new Error('Cloudflare asked this runner to pass a browser check'), { challenged: true })
    if (response.status !== 200) throw new Error(`${path} returned HTTP ${response.status}`)
    return response
  }

  const results = new Map()
  /** Repeat the checks that have not passed. */
  async function run(checks, rounds) {
    let pending = Object.keys(checks)
    for (let round = 1; pending.length && round <= rounds; round += 1) {
      if (round > 1) await wait(ROUND_WAIT_MS)
      for (const name of pending) {
        try {
          results.set(name, { warning: await checks[name]() })
        } catch (error) {
          results.set(name, error.challenged ? { warning: error.message, final: true } : { failure: error.message })
        }
      }
      pending = pending.filter(name => (results.get(name).failure || results.get(name).warning) && !results.get(name).final)
    }
  }

  const build = async () => {
    const { version } = await (await get('/data/detail-build.json')).json()
    if (version !== expected.build) return `the site serves build ${version}, not the one just deployed (${expected.build}), so nothing else was checked`
  }
  await run({ build }, BUILD_ROUNDS)
  if (!results.get('build').failure && !results.get('build').warning) {
    const live = {}
    const checks = Object.entries(CHECKS)
      .filter(([name]) => (name !== 'static page' || expected.staticPath) && (name !== 'function page' || expected.functionPath))
    await run(Object.fromEntries(checks.map(([name, check]) => [name, () => check({ get, expected, live })])), PAGE_ROUNDS)
    // A newer deployment may have replaced this one in the meantime; its own check judges it.
    if ([...results.values()].some(({ failure }) => failure)) {
      if (await build().catch(() => '')) {
        results.clear()
        results.set('build', { warning: `another deployment replaced build ${expected.build} during the check` })
      }
    }
  }
  const list = field => [...results].filter(([, result]) => result[field]).map(([name, result]) => `${name}: ${result[field]}`)
  return { passed: [...results].filter(([, result]) => !result.failure && !result.warning).map(([name]) => name), warnings: list('warning'), failures: list('failure') }
}

/** What the build in `dist` must look like once it is live, with one plugin page of each kind. */
export function expectedDeployment({ build, home, routes, plugins, indexed }) {
  const paths = plugins.map(plugin => `/${pluginRoute(plugin)}`)
  const isStatic = path => routes.exclude.some(rule => path.startsWith(rule.slice(0, -1)))
  return {
    build: build.version,
    browseFile: /data-registry-src="([^"]+)"/.exec(home)[1],
    staticPath: paths.find(isStatic),
    functionPath: paths.find(path => !isStatic(path)),
    indexed,
    indexNeedsFunction: routes.include.includes('/data/plugin-index.json'),
  }
}

async function main() {
  const read = file => readFile(resolve('dist', file), 'utf8')
  const [build, routes, home, { registry, index }] = await Promise.all([
    read('data/detail-build.json').then(JSON.parse), read('_routes.json').then(JSON.parse), read('index.html'), readPublishedSnapshot(),
  ])
  const { passed, warnings, failures } = await checkDeployment({
    site: process.argv[2] || SITE_URL,
    expected: expectedDeployment({ build, home, routes, plugins: registry.plugins, indexed: index.plugins.length }),
  })
  console.log(`Live site check passed: ${passed.join(', ') || 'nothing'}.`)
  for (const warning of warnings) console.warn(`::warning title=Live site check::${warning}`)
  for (const failure of failures) console.error(`::error title=Live site check failed::${failure}`)
  if (failures.length) {
    console.error('The deployment itself finished. Inspect the site before deploying again.')
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`::error title=Live site check failed::${error.message}`)
    process.exitCode = 1
  })
}
