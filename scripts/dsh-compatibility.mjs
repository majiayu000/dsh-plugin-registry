import semver from 'semver'
import { bundleDirectoryFromUrl, parseGithubRepositoryUrl } from './registry-core.mjs'

function sourceKey(url, directory, commit, packageName) {
  return [url.toLowerCase(), directory || '', commit, packageName].join('\n')
}

function pluginKey(plugin) {
  const repository = parseGithubRepositoryUrl(plugin.url)
  if (!repository || !plugin.packageName || !plugin.verifiedCommit) return null
  return sourceKey(
    `https://github.com/${repository.owner}/${repository.repository}`,
    bundleDirectoryFromUrl(plugin.url),
    plugin.verifiedCommit,
    plugin.packageName,
  )
}

/**
 * Copy the registry with the DSH range each package declares and whether the
 * latest published DSH satisfies it. The native index already holds the ranges,
 * read from package.json at the verified commit; only an entry for the same
 * repository, directory, commit, and package name counts. Both fields stay
 * absent when unknown, so readers never mistake missing data for support.
 */
export function withDshCompatibility(registry, index) {
  const ranges = new Map()
  for (const entry of index?.plugins || []) {
    for (const { source, engines } of entry.versions || []) {
      if (source?.type === 'git' && engines?.dsh) {
        ranges.set(sourceKey(source.url, source.path, source.commit, entry.name), engines.dsh)
      }
    }
  }
  const version = semver.valid(registry.harness?.version)
  // Few distinct ranges cover thousands of plugins.
  const supported = new Map()
  const supports = range => {
    if (!supported.has(range)) supported.set(range, semver.satisfies(version, range, { includePrerelease: true }))
    return supported.get(range)
  }
  return {
    ...registry,
    plugins: (registry.plugins || []).map(plugin => {
      const dshRange = ranges.size ? ranges.get(pluginKey(plugin)) : undefined
      if (!dshRange || semver.validRange(dshRange) === null) return plugin
      return { ...plugin, dshRange, ...(version ? { dshCompatible: supports(dshRange) } : {}) }
    }),
  }
}
