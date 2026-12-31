import { escapeHtml } from './prerender-pages.mjs'

// The sitemap protocol allows 50,000 URLs and 50 MB per file, and search engines
// ignore the excess without telling the site. Stay below the URL ceiling.
export const SITEMAP_PART_URLS = 40_000
const SITEMAP_MAX_BYTES = 50_000_000
const SITEMAP_MAX_PARTS = 50_000
const NAMESPACE = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'

function xmlEscape(value) {
  return escapeHtml(value).replace(/&#39;/g, '&apos;')
}

function dateOf(value) {
  return value ? String(value).slice(0, 10) : ''
}

function element(name, { loc, lastmod }) {
  const date = dateOf(lastmod)
  return `  <${name}><loc>${xmlEscape(loc)}</loc>${date ? `<lastmod>${xmlEscape(date)}</lastmod>` : ''}</${name}>`
}

function render(root, name, entries) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} ${NAMESPACE}>\n${entries.map(entry => element(name, entry)).join('\n')}\n</${root}>\n`
}

/**
 * Split `urls` into numbered parts of a fixed size behind one /sitemap.xml index.
 * Parts follow the order of `urls`; pass a stable order, or every sync would move
 * most URLs to another part.
 */
export function createSitemapFiles(urls, homepage, { partUrls = SITEMAP_PART_URLS } = {}) {
  const parts = []
  for (let start = 0; start < urls.length; start += partUrls) {
    const entries = urls.slice(start, start + partUrls)
    parts.push({
      filename: `sitemap-${parts.length + 1}.xml`,
      text: render('urlset', 'url', entries),
      lastmod: entries.reduce((latest, { lastmod }) => dateOf(lastmod) > latest ? dateOf(lastmod) : latest, ''),
    })
  }
  if (parts.length > SITEMAP_MAX_PARTS) throw new Error(`The sitemap index would list ${parts.length} files; the limit is ${SITEMAP_MAX_PARTS}.`)
  const files = [...parts, {
    filename: 'sitemap.xml',
    text: render('sitemapindex', 'sitemap', parts.map(({ filename, lastmod }) => ({ loc: new URL(filename, homepage).href, lastmod }))),
  }]
  for (const { filename, text } of files) {
    const bytes = Buffer.byteLength(text)
    if (bytes > SITEMAP_MAX_BYTES) throw new Error(`${filename} is ${bytes} bytes; a sitemap file may have at most ${SITEMAP_MAX_BYTES}.`)
  }
  return files.map(({ filename, text }) => ({ filename, text }))
}
