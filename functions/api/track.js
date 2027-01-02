import { pluginPathSegmentsFromId } from '../../assets/plugin-route.js'

/*
 * /api/track — anonymous usage events from assets/track.js, written to Workers
 * Analytics Engine. docs/analytics.md documents the columns and the queries.
 * Accepts one batch per page visit, { events: [...] }, and the single event
 * { pluginId, event } that pages cached before batching still send.
 * No cookies, IP addresses, or search text are stored.
 */

const PLUGIN_EVENTS = new Set(['view', 'copy', 'outbound'])
const SEARCH_EVENTS = new Set(['search', 'filter'])
const SURFACES = new Set(['home', 'detail'])
const ORIGINS = new Set(['search', 'category', 'list', 'site', 'external'])
const SCRIPTS = new Set(['han', 'latin', 'mixed', 'other'])
const CATEGORY_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/
// Suggested searches are short words written by this site. Anything longer or
// punctuated is not one, and free text must never reach the dataset.
const PRESET_PATTERN = /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)?$/u
const MAX_PRESET_LENGTH = 16
const MAX_PLUGIN_ID_LENGTH = 200
const MAX_BODY_BYTES = 8192
const MAX_EVENTS = 20
const MAX_INDEX_BYTES = 96

function noContent(headers = {}) {
  return new Response(null, { status: 204, headers })
}

function isObject(input) {
  return Boolean(input) && typeof input === 'object' && !Array.isArray(input)
}

function count(value, limit) {
  return Number.isInteger(value) && value >= 0 ? Math.min(value, limit) : 0
}

export function validateTrackPayload(input) {
  if (!isObject(input)) return { error: 'invalid payload' }
  const event = String(input.event || '').trim()
  if (PLUGIN_EVENTS.has(event)) {
    const pluginId = String(input.pluginId || '').trim()
    if (pluginId.length > MAX_PLUGIN_ID_LENGTH || !pluginPathSegmentsFromId(pluginId)) return { error: 'invalid plugin id' }
    return {
      value: {
        pluginId,
        event,
        ...(SURFACES.has(input.surface) && { surface: input.surface }),
        ...(ORIGINS.has(input.origin) && { origin: input.origin }),
      },
    }
  }
  if (!SEARCH_EVENTS.has(event)) return { error: 'unknown event' }
  const category = CATEGORY_PATTERN.test(input.category) ? input.category : 'all'
  if (event === 'filter' && category === 'all') return { error: 'missing category' }
  const preset = typeof input.preset === 'string' && input.preset.length <= MAX_PRESET_LENGTH && PRESET_PATTERN.test(input.preset) ? input.preset : ''
  return {
    value: {
      event,
      surface: 'home',
      category,
      results: count(input.results, 1e6),
      narrowed: input.narrowed === true,
      ...(event === 'search' && { length: count(input.length, 100), script: SCRIPTS.has(input.script) ? input.script : 'other', preset }),
    },
  }
}

function readEvents(payload) {
  const inputs = Array.isArray(payload?.events) ? payload.events.slice(0, MAX_EVENTS) : [payload]
  return inputs.map(validateTrackPayload).filter(({ value }) => value).map(({ value }) => value)
}

export async function visitorDigest(ip, salt) {
  const address = String(ip || 'unknown')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${address}`))
  return [...new Uint8Array(digest)].slice(0, 8).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function indexKey(value) {
  const bytes = new TextEncoder().encode(value)
  if (bytes.length <= MAX_INDEX_BYTES) return value
  // Analytics Engine drops a data point with a longer index. The full ID stays in blob2.
  return new TextDecoder().decode(bytes.slice(0, MAX_INDEX_BYTES)).replace(/\uFFFD+$/, '')
}

function dataPoint(event, visitor) {
  return {
    // Columns are positional and shared with rows written before batching: append, never reorder.
    blobs: [event.event, event.pluginId || '', visitor, event.surface || '', event.origin || '', event.category || '', event.preset || '', event.script || ''],
    doubles: [event.results || 0, event.length || 0, event.narrowed ? 1 : 0],
    indexes: [indexKey(event.pluginId || event.event)],
  }
}

export async function handleTrack(context) {
  const requestUrl = new URL(context.request.url)
  const origin = context.request.headers.get('origin')
  if (origin && origin !== requestUrl.origin) return noContent({ 'x-track': 'rejected' })

  const contentLength = Number(context.request.headers.get('content-length') || 0)
  if (contentLength > MAX_BODY_BYTES) return noContent({ 'x-track': 'too-large' })
  const contentType = String(context.request.headers.get('content-type') || '').toLowerCase()
  if (!contentType.startsWith('application/json')) return noContent({ 'x-track': 'unsupported' })

  let payload
  try {
    payload = await context.request.json()
  } catch {
    return noContent({ 'x-track': 'unreadable' })
  }
  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_BODY_BYTES) return noContent({ 'x-track': 'too-large' })
  const events = readEvents(payload)
  if (!events.length) return noContent({ 'x-track': 'invalid' })

  const dataset = context.env?.TRACKING
  if (!dataset?.writeDataPoint) return noContent({ 'x-track': 'skipped' })

  // 缺少 TRACK_SALT 时跳过而不是回退到某个公共盐：公共盐会让存储的摘要可被离线暴力枚举，
  // 静默降级等于放弃"匿名访问者摘要"的承诺。
  const salt = context.env.TRACK_SALT
  if (!salt) {
    console.warn('TRACK_SALT is not set; skipping plugin tracking')
    return noContent({ 'x-track': 'skipped' })
  }

  // The digest changes every UTC day, so visits on different days cannot be linked.
  const day = new Date().toISOString().slice(0, 10)
  const visitor = await visitorDigest(context.request.headers.get('CF-Connecting-IP'), `${salt}:${day}`)
  for (const event of events) dataset.writeDataPoint(dataPoint(event, visitor))
  return noContent({ 'x-track': 'recorded' })
}

export function onRequestPost(context) {
  return handleTrack(context)
}
