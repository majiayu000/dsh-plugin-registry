# Harness Registry — DeepSeek Harness Plugin Registry

Harness Registry is a searchable DeepSeek Harness plugin registry for DSH users and plugin authors. It combines a community-curated catalog with GitHub discovery, verifies the installable `dsh.bundle` manifest contract, and exposes comparable plugin metadata and copy-ready install commands.

> Status: pre-release. The registry is available at [plugin.dshdesk.com](https://plugin.dshdesk.com/) and the source is released under the MIT License. See [launch readiness](docs/shipwise-readiness.md).

![Harness Registry browsing verified, curated, and candidate DSH repositories](docs/assets/harness-registry.png)

## Quickstart

- **Find a plugin:** [Browse the registry](https://plugin.dshdesk.com/), search for a task, and open **Install steps** on a result to review its source and command.
- **Browse in DeepSeek Harness:** [Add the community index](#browse-inside-harness) to Discover. It lists Web plugins whose GitHub source is pinned to the checked commit.
- **Publish a plugin:** [Check a public GitHub repository](https://plugin.dshdesk.com/publish#repo-checker-title) and follow the [listing instructions](#add-a-plugin).

The registry reports manifest and patch-file checks. [DSH Desk](https://github.com/majiayu000/dsh-desk#可信插件管理) maintains its own trusted list and shows a separate review before installing a plugin.

## What it provides

- A searchable web directory with categories, trust labels, Stars, Forks, and install commands.
- Curated entries vendored from the community catalog into [`sources/curated.json`](sources/curated.json).
- Automatic discovery from the GitHub `dsh-plugin` topic and the community catalog at `https://awesome-dsh-plugin.com/plugins.json`.
- Manifest verification: discovered repositories must declare a valid `dsh.bundle` object in `package.json`, and its referenced patch file must exist.
- Supply-chain pinning: each verified plugin records the exact `verifiedCommit` HEAD its manifest was checked against.
- Install steps for the web version, the desktop app, and the command line, with notices about unsupported DSH versions, missing npm packages, and commands that are not pinned to the checked commit.
- A public JSON snapshot with schema validation, health gates, and a separate audit queue.
- Snapshot freshness on every page, with a stale warning past 24 hours and an automatic GitHub issue when a scheduled sync fails.
- Strict per-page Content-Security-Policy with icons restricted to GitHub-hosted domains.
- A repository checker that explains whether a plugin is eligible for automatic discovery.
- An optional on-site review form that creates an assigned, public GitHub Issue through a protected Cloudflare Pages Function.

## Query the registry data

The generated snapshot lives at [`public/data/plugins.json`](public/data/plugins.json) and follows [`schema/registry.schema.json`](schema/registry.schema.json). It holds one plugin per line, so a git diff shows which plugins changed. Read it with a JSON parser; the line layout is not part of the contract.

```bash
jq '.stats | {published, curated, automaticallyDiscovered, pendingReview}' public/data/plugins.json
```

Inspect one plugin:

```bash
jq '.plugins[] | select(.id == "omdsh-dev/dsh-at-file") | {id, trustLevel, install}' public/data/plugins.json
```

Validate the snapshot and run the governance tests:

```bash
npm run validate:registry
npm test
```

Run `npm run check:ranking` to check the published snapshot offline. The first
result must have the highest score, even if several entries tie and the snapshot
lists them in a different order. An empty snapshot fails this check.

Backfill GitHub primary-language metadata without rerunning full discovery:

```bash
GH_TOKEN=... npm run backfill:languages
```

## Browse inside Harness

Enable **Custom plugin indexes** under Plugins, open **Discover**, choose **Add index source**, and paste:

```text
https://plugin.dshdesk.com/data/plugin-index.json
```

This is the upstream `format: 1` index, distinct from the website's `schemaVersion: 2` snapshot. It initially covers published Web plugins whose existing GitHub install source is pinned to the checked commit. npm sources and ambiguous or conflicting package identities remain available on the website; they are not silently converted to a different install source. Manifest verification does not establish installation or runtime safety.

`npm run export:plugin-index` reads package metadata and committer timestamps at those exact commits, validates the output with the official parser, and writes the index atomically. It reuses unchanged commit metadata from the previous index. Network failures, 5xx and rate-limit responses from GitHub are retried up to three times per request; a request that still fails aborts the export and leaves the previous index in place. The scheduled sync exports and deploys it alongside the website data; build remains offline. Installation, compatibility checks and confirmation stay in Harness.

## How discovery works

```text
Vendored curated catalog (sources/curated.json) ─┐
                                                 ├─ normalize ─ verify ─ governance ─ public registry
GitHub topic + community catalog candidates ──────┘                              └──── audit queue
```

Curated repositories receive the `curated` trust level. Automatically discovered repositories are installable only when their root `package.json` contains a valid `dsh.bundle`; these receive `manifest_verified`. Pending repositories remain visible as GitHub candidates without an install command, while blocked and quarantined repositories stay hidden. The website's default browse list and homepage counts also hide low-signal installable entries (bulk-published entries with no stars, forks, or release of their own, and exact duplicates); they stay in the snapshot, detail pages, and API and appear under the "All entries" filter. The full policy is documented in [registry governance](docs/registry-governance.md).

The live community catalog supplies repository identities only, so plugins without the topic can enter the same GitHub metadata, manifest, patch, and governance checks. Its descriptions, install commands, and trust assertions are not imported; manually curated entries remain in `sources/curated.json`. Private repositories and repositories whose visibility is unknown do not enter public output. An incomplete or unavailable community response emits an Actions warning and retries prior discovered and audit repository identities through the usual GitHub checks. If no complete prior snapshot exists, the refresh fails and preserves the current files. Limited unauthenticated runs do not fetch this source. GitHub credentials are sent only to the GitHub API.

The GitHub Actions workflow is scheduled every two hours, but GitHub skips many scheduled runs and one sync takes over an hour, so the snapshot really refreshes several times a day: 48 times in the 14 days before 2026-12-31, with a median gap of 6 hours. When the registry changes, the same workflow commits the snapshot and deploys its verified build artifact to Cloudflare Pages, so sync commits created with `GITHUB_TOKEN` do not depend on a second `push` event. Push and manual Pages deployments use the committed index. Index export changes take effect when the scheduled sync next writes it. A health gate prevents an unauthenticated partial discovery run, an unexpectedly smaller complete snapshot, or partially answered GitHub GraphQL batches from replacing healthy data. Repositories that GitHub reports as `NOT_FOUND` (deleted, renamed, or private) are treated as absent rather than as partial data; genuine partial responses log a warning above 3% of requests and stop the sync above 5%. If a scheduled sync fails or is cancelled (a job that exceeds its 110-minute timeout ends as cancelled), the workflow opens a titled tracking issue and closes it after a subsequent sync successfully deploys.

A sync also records the latest published DSH release in `harness`, the state of each npm install command in `plugin.npm`, and in `plugin.firstSeenAt` when a plugin was first listed. Entries listed before tracking began have no `firstSeenAt`. These checks keep their previous result when npm is unavailable and never stop a sync.

After each deployment, `npm run check:deployment` waits up to two minutes until the live site serves the new build. Then it reads the homepage and its script, one static plugin page, one plugin page that needs a Function, and `plugin-index.json`. A failure marks the run as failed and never deploys again. If the new build does not appear, or if Functions are not running, it only warns.

## Detail delivery on Cloudflare Pages

The production homepage renders its initial eight listings, global counts, and filter choices at build time. It does not download registry data while idle. `assets/browse-loader.js` runs before the page is parsed: it shows clicks and typing at once, records them, and downloads all page modules in parallel; `assets/page-browse.js` then carries out what was recorded.

Data arrives in two steps. For every category and sort order the build writes the first 120 plugins of the default list and its total to `data/browse-<version>-<category>-<sort>.json` (`scripts/browse-files.mjs`), so choosing a category, sorting, and loading more fetch one small file. Searching, the other filters, and going past 120 plugins fetch the complete content-addressed browse document once; the page reports `data-registry-hydration="partial"` until that has happened and `"ready"` afterwards. Both files use the same columnar format, in which columns with repeated values store each value once (`assets/browse-snapshot.js`). Documents from earlier builds still load. Both sort by the time of the snapshot, to the minute, so the rows on screen stay in place when the complete document takes over. While a download runs, the previous list stays visible but dimmed; the wait and a failure with its retry button are shown above the list, or next to “load more” when that was clicked. The tradeoff is that the first search still waits for the complete document, about 3.7 MB compressed for 37,860 plugins.

Search runs in the browser. It matches Chinese and English names for the same need ([synonym list](assets/search-synonyms.js)), splits long Chinese phrases into known words, accepts a pasted GitHub link, `owner/repo` or install command, and suggests a spelling when a name matches nothing. When few plugins match every word, similar ones follow under their own heading. After changing the synonyms, the weights in `assets/registry-search.js` or `RANKING_CONFIG.search`, run `npm run check:search`: it runs a set of standard queries against the current snapshot and lists where the expected plugins rank. It depends on live data, so it is deliberately not part of `npm test` or the scheduled sync.

`npm run check:performance` opens the production build in desktop and mobile Chromium. It checks the existing 60 KB Brotli HTML budget and 1.1 MB budget against same-origin files actually requested while idle, rejects any idle registry-data fetch, then verifies that a category needs one small file, that search covers the complete directory and reuses its download, and that a failed download can be retried. Sizes are local Brotli-11 estimates of response bodies, not measured wire bytes; external avatars are excluded. The browse files are measured separately with the settings that matched Cloudflare's own Brotli output within 1% (quality 4, 128 KB window): at most 120 bytes per plugin for the complete document and 60 KB for a first screen. Run `npx playwright install chromium` before this browser check; CI installs the browser and runs the check after building.

The homepage and dashboard are prerendered. About half of the plugin pages are deployed as static files; the others are rendered by a Pages Function. Both contain the same complete HTML (including canonical URLs, structured data, and inline hydration data). `GET /api/plugins/{owner}/{repo}/{qualifier...}/` returns the same detail record as JSON; both routes support HEAD. Install buttons read the record from its static shard instead, so they spend no Functions quota. Missing plugins return 404, malformed paths return 400, and broken snapshot assets fail with 500. Errors are not cached. `/plugins/` leads to the homepage and `/plugins/{owner}/` to a search for that owner.

The build derives 256 detail shards from the existing registry snapshot. Each request reads the small `data/detail-build.json` version artifact. On a cache miss, HTML loads one shard and the compiled HTML template; JSON loads only the shard. Successful responses use the Workers Cache API and `Cache-Control: public, max-age=300`, so a repeat view within five minutes needs no request. The edge cache key includes a fresh version generated into that artifact on each build, so a new deployment cannot reuse the previous build’s HTML or data. No build-environment variables are required at runtime. This avoids a full snapshot parse per request. Dynamic requests still consume Pages Functions quota, and shard size grows with the dataset.

The static share is chosen by the build in `scripts/static-plugin-pages.mjs`: the owners of the first entries in the default order, then whole owner initials until the 20,000-file limit of the free plan is nearly used. The build lists those path prefixes under `exclude` in `_routes.json`, so requests there never reach a Function. The share shrinks as the catalog grows; no page depends on being in it. See [Functions quota](docs/functions-quota.md) for the numbers and the alternatives.

Before pages are generated, the build joins the DSH version ranges from `data/plugin-index.json` to the registry entries (same repository, directory, commit, and package name) as `dshRange`, and compares them with `harness.version` as `dshCompatible`. Both fields are absent when unknown. They appear in the browse snapshot and the detail records, not in `/data/plugins.json`.

`/sitemap.xml` is an index of numbered parts with at most 40,000 URLs each.

The free plan allows 100,000 Functions invocations a day across the whole Cloudflare account and resets at 00:00 UTC. Once they are spent, Pages serves static assets only. `public/_redirects` then answers `/plugins/*` with the unrendered detail template, whose script loads the record from its static shard, so plugin pages stay usable without server-rendered metadata; page tracking and the submission form pause until the reset. Static plugin pages are not affected. The project must stay on **Fail open** (Settings → Runtime) for this to work. Page tracking sends at most one request per page visit; [docs/analytics.md](docs/analytics.md) lists the events and the queries that read them. The build writes `_routes.json` so that only paths that need a Function spend an invocation; a new file under `functions/` must be covered by `FUNCTION_ROUTES` in `scripts/generate-seo.mjs`.

Cloudflare Pages caps each uploaded file at 25 MiB. The website's `/data/plugins.json` normally serves the minified complete snapshot. If that is too large, the build keeps all rows and the [required schema fields](schema/registry.schema.json). When even that projection exceeds 25 MiB, the build stores its exact UTF-8 bytes as a gzip asset; a Pages Function streams ordinary JSON at the same URL. Consumers do not need to decompress or switch endpoints. Use Wrangler Pages dev for this route (plain static hosting does not run Functions). The canonical [git snapshot](public/data/plugins.json) and existing browse and detail data are unchanged. Legacy redirects resolve ID casing from a single existing detail shard. If the packed file or another asset eventually exceeds the upload cap, the build still fails before publishing its marker; [paged search](https://github.com/majiayu000/dsh-plugin-registry/issues/106) is separate.

The native `data/plugin-index.json` is deployed minified for the same reason, without the empty metadata that index readers restore themselves and with one string for descriptions that are identical in both languages, while the git copy keeps one plugin per line. When the minified copy exceeds 25 MiB, the build stores it as a gzip asset and a Pages Function streams ordinary JSON at the same URL, exactly like `/data/plugins.json`. The browse snapshot, detail shards, and sitemap also grow with the registry, so postbuild checks every file in `dist` against the ceiling before it writes the build marker, and logs a warning once a file without a fallback passes 85% of it. An oversized file fails `npm run build`, which the scheduled sync runs before committing and pushing the snapshot, rather than failing later in `wrangler pages deploy`.

This adapts the snapshot-backed dynamic routing used by the [Astro integrations directory](https://github.com/withastro/astro.build/blob/main/src/pages/integrations/%5B...page%5D.astro). Static HTML for every plugin would exceed the file-count ceiling; a full database-backed registry adds infrastructure this read-only catalog does not need. No new database, storage binding, or frontend framework is required.

Use `npm run dev:cloudflare` to build and run the actual detail routes locally. `npm run dev` remains useful for frontend work and serves the detail shards, but Vite alone does not run Pages Functions. Verification: `npm test`, `npm run build`, `npm run check:performance`, then exercise HTML/JSON, cache hits, 404s, and installs with Wrangler Pages dev.

## Add a plugin

For automatic discovery:

1. Publish a real, public, non-fork GitHub repository.
2. Declare an installable `dsh.bundle` object in the plugin `package.json` (root or a path listed in `dsh.bundles`).
3. Make sure the referenced patch file exists and is a top-level YAML array (empty `[]` is valid).
4. Add the `dsh-plugin` GitHub topic.
5. Wait for the next registry sync. It runs several times a day; no submission is needed.

Check a local checkout before publishing:

```bash
npm run check:plugin -- ./hello-plugin
```

For a public repository, run `npm run check:plugin -- owner/repo`. If GitHub blocks or rate-limits a read, or returns a server error, the CLI reports the failed step and exits without retrying. Only a 404 on the corresponding file read reports `package_missing` or `patch_file_missing`; check repository visibility before changing files.

Use the public [repository checker and troubleshooting guide](https://plugin.dshdesk.com/publish#troubleshooting), or <http://localhost:5173/publish.html> in local development. When the Cloudflare submission channel is configured, authors can submit a trackable review request without leaving the page; GitHub remains available as a fallback. See [submission review setup](docs/submission-review.md).

## Known limitations

- Manifest and patch-file verification confirm the bundle overlay exists and is a top-level YAML array; they are not an installation test, security audit, or endorsement of plugin code.
- GitHub install commands are pinned to `verifiedCommit` when that SHA was recorded. npm-style specs are not commit-pinned. Each sync records in `plugin.npm` whether npm still serves the package, whether its author deprecated that version, and which DSH versions it declares; it does not compare the package with the repository.
- Stars, Forks, descriptions, Topics, and primary languages are point-in-time GitHub metadata and can lag until the next sync.
- A complete discovery refresh requires a GitHub token; unauthenticated runs inspect only recent candidates and cannot overwrite a complete snapshot.
- The browser-based repository checker uses the unauthenticated GitHub API and may encounter rate limits.
- The Cloudflare Pages site tracks `main`; formal versioned releases are not yet available.

## Development

Requirements: Node.js 22 and npm.

```bash
git clone https://github.com/majiayu000/dsh-plugin-registry.git
cd dsh-plugin-registry
npm ci
npm run dev
```

Open <http://localhost:5173> to browse, search, filter, and inspect the local registry.

Run the checks from the checkout:

```bash
npm test
npm run validate:registry
npm run build
```

To refresh registry data, provide a GitHub token with public repository read access:

```bash
GITHUB_TOKEN=... npm run sync:plugins
```

To regenerate the vendored curated catalog from the current snapshot:

```bash
npm run export:curated
```

If the snapshot replaces a vendored GitHub subdirectory with a commit pin at the same
repository's root, export stops without writing. Refresh the snapshot with
`npm run sync:plugins` first. For an intentional move to the root, update the
install command in `sources/curated.json` before exporting.

Do not commit tokens or generated credentials. See [CONTRIBUTING.md](CONTRIBUTING.md) for the change workflow.

### Languages

Pages ship Chinese text and `assets/i18n.js` replaces it for English readers. The language comes from `?lang=en` or `?lang=zh` in the address, then the saved choice, then the browser. A link with `lang` applies to that tab only and does not change the saved choice.

Texts are translated whole, never word by word. Every Chinese text in the HTML pages needs an entry in the `assets/i18n.js` dictionary; `tests/i18n.test.mjs` lists the missing ones. Text that comes from registry data, such as descriptions and categories, carries its English version in a `data-en` attribute written by `scripts/prerender-pages.mjs`. Mark text written by plugin authors with `data-dyn` so the dictionary leaves it alone.

### Project structure

- `assets/` contains the registry UI modules, styles, and translations.
- `public/data/plugins.json` is the generated public registry snapshot.
- `scripts/` contains discovery, normalization, and validation tooling.
- `functions/` contains Cloudflare Pages server-side routes for review submissions.
- `schema/registry.schema.json` defines the published snapshot contract.
- `tests/` covers registry governance and browser-facing behavior.

## Support and security

- Bugs, data corrections, and feature requests: [GitHub Issues](https://github.com/majiayu000/dsh-plugin-registry/issues)
- Sensitive vulnerabilities: [private vulnerability report](https://github.com/majiayu000/dsh-plugin-registry/security/advisories/new)
- Security policy: [SECURITY.md](SECURITY.md)

## License

Harness Registry is available under the [MIT License](LICENSE).

---

## Related Tools from the Same Stack

If you run coding agents every day, these companion tools are maintained in the same ecosystem:

- **[Fibo](https://fibo.page/?utm_source=github&utm_medium=readme&utm_campaign=dsh-plugin-registry)** — Native macOS workbench for running parallel Claude Code & Codex sessions without losing context.
- **[Remem](https://github.com/majiayu000/remem?utm_source=github&utm_medium=readme&utm_campaign=dsh-plugin-registry)** — Local-first encrypted persistent memory across Claude Code and Codex sessions.
- **[ccstats](https://github.com/majiayu000/ccstats?utm_source=github&utm_medium=readme&utm_campaign=dsh-plugin-registry)** — Local-first CLI & desktop analytics for token usage and costs.
