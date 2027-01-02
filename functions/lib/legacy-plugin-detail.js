import { pluginRouteFromId, pluginShardFilename } from '../../assets/plugin-route.js'

async function canonicalPluginId(context, requestedId) {
  // ASSETS bypasses Functions. Read a single static shard for this casing lookup.
  const url = new URL(`/data/plugin-shards/${pluginShardFilename(requestedId)}.json`, context.request.url)
  const response = await context.env.ASSETS.fetch(url)
  if (!response.ok) throw new Error(`Unable to load the plugin registry: HTTP ${response.status}.`)
  const { documents } = await response.json()
  if (!documents || typeof documents !== 'object' || Array.isArray(documents)) throw new Error('Invalid plugin detail shard.')
  const key = requestedId.trim().toLowerCase()
  if (!Object.hasOwn(documents, key)) return requestedId
  const id = documents[key]?.plugin?.id
  if (typeof id !== 'string' || id.toLowerCase() !== key) throw new Error('Invalid canonical plugin id in shard.')
  return id
}

export async function handleLegacyPluginDetail(context) {
  const requestUrl = new URL(context.request.url)
  const requestedId = requestUrl.searchParams.get('plugin')
  // The unrendered template has nothing to show without a plugin.
  if (!pluginRouteFromId(requestedId)) return Response.redirect(new URL('/', requestUrl).href, 302)

  const canonicalId = await canonicalPluginId(context, requestedId)
  const route = pluginRouteFromId(canonicalId)
  if (!route) throw new Error(`Unable to redirect legacy plugin id: invalid canonical id ${canonicalId}.`)

  const target = new URL(`/${route}`, requestUrl.origin)
  return new Response(null, {
    status: 308,
    headers: {
      location: target.href,
      'cache-control': 'public, max-age=3600',
    },
  })
}
