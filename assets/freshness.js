/* Age and time of the published snapshot, shared by the pages and the prerender step. */

/** "数据更新于 3 小时前" for a snapshot date, or an empty string without a valid one. */
export function freshnessLabel(generatedAt, now = Date.now(), english = false) {
  const hours = snapshotAgeHours(generatedAt, now)
  if (hours == null) return ''
  if (hours < 1) return english ? 'Data updated just now' : '数据刚刚更新'
  if (hours < 24) return english ? `Data updated ${Math.floor(hours)}h ago` : `数据更新于 ${Math.floor(hours)} 小时前`
  return english ? `Data updated ${Math.floor(hours / 24)}d ago` : `数据更新于 ${Math.floor(hours / 24)} 天前`
}

export function isStale(generatedAt, now = Date.now()) {
  return snapshotAgeHours(generatedAt, now) >= 24
}

function snapshotAgeHours(generatedAt, now) {
  const generated = Date.parse(generatedAt)
  return Number.isNaN(generated) ? null : Math.max(0, (now - generated) / 36e5)
}

/** The date in one time zone (the visitor's by default), always naming that zone. */
export function snapshotTime(generatedAt, { english = false, timeZone } = {}) {
  const generated = Date.parse(generatedAt)
  if (Number.isNaN(generated)) return ''
  const locale = english ? 'en-US' : 'zh-CN'
  const text = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone }).format(generated)
  const zone = new Intl.DateTimeFormat(locale, { timeZoneName: 'short', timeZone }).formatToParts(generated)
    .find(part => part.type === 'timeZoneName').value
  return english ? `${text} (${zone})` : `${text}（${zone}）`
}

/** Refresh every freshness badge on the page for the visitor's clock, language and time zone. */
export function showFreshness(generatedAt, english) {
  const text = freshnessLabel(generatedAt, Date.now(), english)
  if (!text) return
  document.querySelectorAll('[data-freshness]').forEach(badge => {
    badge.textContent = text
    badge.hidden = false
    badge.classList.toggle('stale', isStale(generatedAt))
    badge.title = (english ? 'Snapshot generated at ' : '快照生成时间：') + snapshotTime(generatedAt, { english })
  })
}
