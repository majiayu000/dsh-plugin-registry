import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pluginRoute } from '../assets/plugin-route.js'

const SITE_URL = 'https://plugin.dshdesk.com/'
const ROUNDS = 3
const ROUND_WAIT_MS = 15_000
const REQUEST_TIMEOUT_MS = 30_000

// A round costs five requests, of which only the plugin page needs a Function.
const CHECKS = {
  async build({ get, expected, live }) {
    live.build = (await (await get('/data/detail-build.json')).json()).version
    if (live.build !== expected.build) return { warning: `the site serves build ${live.build}, not the one just deployed (${expected.build})` }
  },
  async home({ get, live }) {
    const html = await (await get('/')).text()
    live.script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    if (!live.script || !html.includes('</html>')) throw new Error('the page has no application script')
  },
  async script({ get, live }) {
    if (!live.script) return { warning: 'not checked because the homepage named no script' }
    const type = (await get(live.script)).headers.get('content-type') || ''
    if (!type.includes('javascript')) throw new Error(`${live.script} is served as ${type || 'an unknown type'}`)
  },
  async plugin({ get, expected }) {
    const html = await (await get(expected.pluginPath)).text()
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]
    if (canonical && new URL(canonical).pathname === expected.pluginPath) return undefined
    if (canonical || !html.includes('</html>')) throw new Error(`${expected.pluginPath} did not return that plugin's page`)
    // public/_redirects answers with the bare template when Functions cannot run.
    return { warning: `${expected.pluginPath} is served as the static fallback; the daily Functions quota is probably spent` }
  },
  async index({ get, expected, live }) {
    const index = await (await get('/data/plugin-index.json')).json()
    const count = Array.isArray(index?.plugins) ? index.plugins.length : 0
    if (index?.format !== 1 || !count) throw new Error('plugin-index.json is not a plugin index')
    if (live.build === expected.build && count !== expected.indexed) throw new Error(`plugin-index.json lists ${count} plugins instead of ${expected.indexed}`)
  },
}

/** Read the live site after a deployment. It only reports: a failure never deploys again. */
export async function checkDeployment({ site = SITE_URL, expected, fetchImpl = fetch, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  const live = {}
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
  let pending = Object.keys(CHECKS)
  for (let round = 1; pending.length && round <= ROUNDS; round += 1) {
    // A new deployment takes a few seconds to reach every location.
    if (round > 1) await wait(ROUND_WAIT_MS)
    for (const name of pending) {
      try {
        results.set(name, await CHECKS[name]({ get, expected, live }) || {})
      } catch (error) {
        results.set(name, error.challenged ? { warning: error.message, final: true } : { failure: error.message })
      }
    }
    pending = pending.filter(name => (results.get(name).failure || results.get(name).warning) && !results.get(name).final)
  }
  const list = field => [...results].filter(([, result]) => result[field]).map(([name, result]) => `${name}: ${result[field]}`)
  return { passed: [...results].filter(([, result]) => !result.failure && !result.warning).map(([name]) => name), warnings: list('warning'), failures: list('failure') }
}

async function main() {
  const load = async file => JSON.parse(await readFile(resolve(file), 'utf8'))
  const [build, registry, index] = await Promise.all(['dist/data/detail-build.json', 'public/data/plugins.json', 'public/data/plugin-index.json'].map(load))
  const { passed, warnings, failures } = await checkDeployment({
    site: process.argv[2] || SITE_URL,
    expected: { build: build.version, pluginPath: `/${pluginRoute(registry.plugins[0])}`, indexed: index.plugins.length },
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
