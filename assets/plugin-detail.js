import { pluginPathSegmentsFromId, pluginShardFilename } from './plugin-route.js'

export function findPluginById(plugins, requestedId) {
  const normalizedId = String(requestedId || '').trim().toLowerCase()
  if (!normalizedId || !Array.isArray(plugins)) return null
  return plugins.find(plugin => String(plugin?.id || '').toLowerCase() === normalizedId) || null
}

export function readPluginDocument(document, requestedId) {
  const element = document.getElementById('plugin-data')
  if (!element) throw new Error('Missing embedded plugin data')
  const data = JSON.parse(element.textContent)
  if (!data?.plugin || !findPluginById([data.plugin], requestedId)) {
    throw new Error('Invalid embedded plugin data')
  }
  return data
}

/** Read `/plugins/{owner}/{repo}/{qualifier...}/` back into the plugin ID it was built from. */
export function pluginIdFromPath(pathname) {
  const match = /^\/plugins\/(.+?)\/?$/.exec(pathname)
  if (!match) return null
  let segments
  try { segments = match[1].split('/').map(decodeURIComponent) } catch { return null }
  const [owner, repository, ...qualifier] = segments
  const id = `${owner}/${repository}${qualifier.length ? `#${qualifier.join('/')}` : ''}`
  return pluginPathSegmentsFromId(id)?.length === segments.length ? id : null
}

/**
 * Load one plugin's detail record from its static shard, or null when the shard
 * does not list it. Static assets keep working when the Functions quota is spent.
 */
export async function loadPluginDocument(pluginId, fetchImpl = fetch) {
  const response = await fetchImpl(`data/plugin-shards/${pluginShardFilename(pluginId)}.json`)
  if (!response.ok) throw new Error(`Plugin detail HTTP ${response.status}`)
  const { documents } = await response.json()
  if (!documents || typeof documents !== 'object' || Array.isArray(documents)) throw new Error('Invalid plugin detail shard')
  const key = String(pluginId).trim().toLowerCase()
  if (!Object.hasOwn(documents, key)) return null
  if (!findPluginById([documents[key]?.plugin], key)) throw new Error('Invalid plugin detail record')
  return documents[key]
}
