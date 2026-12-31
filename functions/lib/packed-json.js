// Serve a public JSON document that the build may have stored compressed.
// Under the static-file limit, retain Pages' normal asset delivery.
export async function servePackedJson({ request, env, next }, { flag, asset: assetPath }) {
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  const unavailable = () => new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } })
  const build = await env.ASSETS.fetch(new URL('/data/detail-build.json', request.url))
  if (!build.ok) return unavailable()
  const marker = await build.json()
  if (!marker.version) return unavailable()
  if (!marker[flag]) return next()

  // This is an opaque gzip file, not HTTP-encoded JSON. Don't forward Range:
  // offsets in the compressed stream aren't offsets in the public representation.
  const headers = new Headers({ 'accept-encoding': 'identity' })
  for (const name of ['if-none-match', 'if-modified-since']) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name))
  }
  const asset = await env.ASSETS.fetch(new Request(new URL(assetPath, request.url), {
    method: request.method, headers,
  }))
  if (asset.status !== 200 && asset.status !== 304) return unavailable()
  if (asset.headers.get('content-type')?.includes('text/html')) return unavailable()
  const output = new Headers(asset.headers)
  for (const name of ['content-encoding', 'content-length', 'accept-ranges', 'content-range']) output.delete(name)
  output.set('content-type', 'application/json; charset=utf-8')
  output.set('cache-control', 'public, max-age=0, must-revalidate')
  output.set('x-content-type-options', 'nosniff')
  output.set('access-control-allow-origin', '*')
  const body = head || asset.status === 304 ? null : asset.body.pipeThrough(new DecompressionStream('gzip'))
  return new Response(body, { status: asset.status, headers: output })
}
