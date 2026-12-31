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

async function loadShard(key, fetchImpl) {
  const response = await fetchImpl(`data/plugin-shards/${pluginShardFilename(key)}.json`)
  if (!response.ok) throw new Error(`Plugin detail HTTP ${response.status}`)
  const shard = await response.json()
  if (!shard.documents || typeof shard.documents !== 'object' || Array.isArray(shard.documents)) throw new Error('Invalid plugin detail shard')
  return shard
}

/**
 * Load one plugin's detail record from its static shard, or null when the shard
 * does not list it. Static assets keep working when the Functions quota is spent.
 */
export async function loadPluginDocument(pluginId, fetchImpl = fetch) {
  const key = String(pluginId).trim().toLowerCase()
  const { documents } = await loadShard(key, fetchImpl)
  if (!Object.hasOwn(documents, key)) return null
  if (!findPluginById([documents[key]?.plugin], key)) throw new Error('Invalid plugin detail record')
  return documents[key]
}

/**
 * List every plugin published from one repository: the one in its root, then
 * those in subdirectories, whose IDs hash to other shards and are therefore
 * repeated by repository in this one.
 */
export async function loadRepositoryListings(repository, fetchImpl = fetch) {
  const key = String(repository).trim().toLowerCase()
  const { documents, repositories } = await loadShard(key, fetchImpl)
  const root = Object.hasOwn(documents, key) ? [documents[key].plugin] : []
  const packages = repositories && Object.hasOwn(repositories, key) ? repositories[key] : []
  return root.concat(packages).map(plugin => ({ id: plugin.id, source: plugin.source }))
}
