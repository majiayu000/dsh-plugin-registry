import { readFile } from 'node:fs/promises'
import { toBrowseDocument } from '../../assets/browse-snapshot.js'
import { prerenderDashboard, prerenderRegistryHome } from '../../scripts/prerender-pages.mjs'

const icon = 'data:image/svg+xml,%3Csvg%20xmlns="http://www.w3.org/2000/svg"/%3E'
const entry = (id, fields) => ({
  id, owner: id.split('/')[0], name: id.split('/')[1], url: `https://github.com/${id}`, icon,
  source: 'curated', category: 'tools', language: 'TypeScript', stars: 20, forks: 2,
  pushedAt: '2026-12-01T00:00:00Z', trustLevel: 'manifest_verified', verification: { manifest: 'shape_validated' }, ...fields,
})

export const registry = {
  schemaVersion: 2,
  generatedAt: '2026-12-31T02:06:18.000Z',
  categories: { tools: { zh: '工具与能力', en: 'Tools & Capabilities' }, memory: { zh: '记忆', en: 'Memory' } },
  plugins: [
    entry('acme/terminal-kit', { stars: 90, description: { zh: '终端界面套件', en: 'A terminal toolkit' } }),
    entry('acme/dsh-memory', { stars: 50, category: 'memory', source: 'discovered', topics: ['memory'], description: { zh: '长期记忆', en: 'Long-term memory' } }),
    // Author text made of words the site itself translates elsewhere.
    entry('acme/chinese-only', { name: '插件', description: { zh: '搜索插件' }, stars: 30 }),
  ],
}

/** Serve the fixture instead of the live data; with `prerendered`, also the pages the build writes from it. */
export async function serveRegistry(page, { prerendered = false } = {}) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:\d+\/)/, route => route.abort())
  await page.route('**/data/version.json', route => route.fulfill({ json: { schemaVersion: 1, generatedAt: registry.generatedAt } }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: registry }))
  if (!prerendered) return
  await page.route('**/data/browse-fixture.json', route => route.fulfill({ json: toBrowseDocument(registry) }))
  const html = file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8')
  const home = prerenderRegistryHome(await html('index.html'), registry, 'data/browse-fixture.json', 'https://example.invalid/')
  const dashboard = prerenderDashboard(await html('dashboard.html'), registry)
  await page.route(url => url.pathname === '/', route => route.fulfill({ contentType: 'text/html', body: home }))
  await page.route(url => url.pathname === '/dashboard', route => route.fulfill({ contentType: 'text/html', body: dashboard }))
}

/** Chinese texts a reader sees, except names and descriptions written by plugin authors. */
export function visibleChinese(page) {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const texts = []
    while (walker.nextNode()) {
      const { nodeValue, parentElement } = walker.currentNode
      const own = !parentElement.closest('[data-dyn]') || parentElement.closest('.pill, .prow-updated')
      if (own && /\p{Script=Han}/u.test(nodeValue) && !parentElement.closest('.locale-switch, .pavatar, script, style') && parentElement.checkVisibility()) texts.push(nodeValue.trim())
    }
    return texts
  })
}
