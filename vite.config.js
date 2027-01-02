import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { withDshCompatibility } from './scripts/dsh-compatibility.mjs'
import { createDetailShards, createRepositoryShards } from './scripts/generate-seo.mjs'

// Detail shards are written after `vite build`. Derive them from the committed
// snapshot while developing, so detail pages and install buttons work there too.
async function readDevelopmentShards() {
  const [registry, index] = await Promise.all(['plugins', 'plugin-index'].map(name =>
    readFile(resolve(import.meta.dirname, `public/data/${name}.json`), 'utf8').then(JSON.parse)))
  return { documents: createDetailShards(withDshCompatibility(registry, index)), repositories: createRepositoryShards(registry) }
}

function developmentDetailShards() {
  let shards
  return {
    name: 'development-detail-shards',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/data/plugin-shards', async (request, response, next) => {
        const id = /^\/([0-9a-f]{2})\.json(?:\?|$)/.exec(request.url)?.[1]
        if (!id) return next()
        try {
          shards ||= readDevelopmentShards()
          const { documents, repositories } = await shards
          response.setHeader('content-type', 'application/json')
          response.end(JSON.stringify({ homepage: '/', documents: documents.get(id), repositories: repositories.get(id) }))
        } catch (error) { next(error) }
      })
    },
  }
}

// Pages ship Chinese text, and page scripts reach assets/i18n.js only after other
// downloads. Request it from the head instead, so English readers get their text at once.
// The extra attribute keeps generate-seo.mjs from taking this tag for the page script.
function earlyTranslations() {
  return {
    name: 'early-translations',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const chunk = Object.values(bundle || {}).find(({ type, moduleIds }) => type === 'chunk' && moduleIds.some(id => id.endsWith('/assets/i18n.js')))
        if (bundle && !chunk) throw new Error('The build has no chunk with assets/i18n.js')
        const source = `/${chunk?.fileName || 'assets/i18n.js'}`
        if (html.includes(`src="${source}"`)) return html
        return html.replace('<title>', `<script type="module" data-i18n crossorigin src="${source}"></script>\n<title>`)
      },
    },
  }
}

export default defineConfig({
  plugins: [developmentDetailShards(), earlyTranslations()],
  build: {
    rollupOptions: {
      input: {
        notFound: resolve(import.meta.dirname, '404.html'),
        registry: resolve(import.meta.dirname, 'index.html'),
        detail: resolve(import.meta.dirname, 'plugin-detail.html'),
        publish: resolve(import.meta.dirname, 'publish.html'),
        policy: resolve(import.meta.dirname, 'policy.html'),
        dashboard: resolve(import.meta.dirname, 'dashboard.html'),
      },
    },
  },
})
