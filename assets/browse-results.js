/* 搜索结果区：列表行、结果说明和没有结果时的下一步。只负责画，不改筛选状态。 */
const PUBLISH_PAGE = '/publish'

/* message 由文字和要原样显示的用户输入交替组成；后者包一层 data-dyn，避免被界面翻译改写。 */
function line(className, message) {
  const element = document.createElement('p')
  element.className = className
  for (const part of message) {
    if (typeof part === 'string') { element.append(part); continue }
    const child = document.createElement(part.href ? 'a' : 'q')
    child.textContent = part.text
    if (part.href) child.href = part.href
    else child.setAttribute('data-dyn', '')
    element.append(child)
  }
  return element
}

function button(label, attribute) {
  const element = document.createElement('button')
  element.className = 'btn btn-sm'
  element.type = 'button'
  element.setAttribute(attribute, '')
  element.textContent = label
  return element
}

/* 结果不是逐字匹配时说明原因；没有特别情况返回 null。 */
function explanation(result, english) {
  const typed = { text: result.query }
  if (result.unlisted) {
    const repository = { text: result.unlisted }
    const publish = { text: english ? 'Submit it' : '提交收录', href: PUBLISH_PAGE }
    return english
      ? [repository, ' is not listed here yet. ', publish, result.rows.length ? '. These plugins have a similar name.' : '.']
      : [repository, ' 还没有收录。', publish, result.rows.length ? '，或看看下面名称相近的插件。' : '。']
  }
  if (!result.rows.length) return null
  if (result.match === 'corrected') {
    const corrected = { text: result.corrected }
    return english ? ['No results for ', typed, '. Showing results for ', corrected, '.'] : ['没有找到 ', typed, '，下面是 ', corrected, ' 的结果。']
  }
  if (result.match === 'similar') {
    return english ? ['Nothing matches all of ', typed, '. These come closest.'] : ['没有完全符合 ', typed, ' 的插件，下面是比较接近的。']
  }
  return null
}

function emptyState(result, english) {
  const element = document.createElement('div')
  element.className = 'prow-empty'
  element.setAttribute('role', 'listitem')
  const title = document.createElement('strong')
  title.textContent = english ? 'No matching plugins.' : '没有找到匹配的插件。'
  element.append(title)
  const reason = explanation(result, english)
  if (reason) element.append(line('prow-empty-tip', reason))
  const actions = document.createElement('div')
  actions.className = 'prow-empty-actions'
  const count = value => value.toLocaleString()
  if (result.elsewhere) actions.append(button(english ? `Search all plugins (${count(result.elsewhere)})` : `在全部插件中搜索（${count(result.elsewhere)} 个）`, 'data-search-everywhere'))
  if (result.hidden) actions.append(button(english ? `Show ${count(result.hidden)} hidden low-signal entries` : `显示已隐藏的 ${count(result.hidden)} 个低信号条目`, 'data-show-all-listings'))
  if (actions.childElementCount) element.append(actions)
  else if (result.query && !result.unlisted) {
    element.append(line('prow-empty-tip', [english
      ? 'Try a shorter or more common word, such as “translate”, or paste a GitHub link.'
      : '换个更短、更常见的说法，例如“翻译”，或直接粘贴 GitHub 链接。']))
  }
  return element
}

/*
 * result：rows 是按显示顺序排好的插件，前 exact 个完全匹配；
 *         match、corrected、unlisted、hidden 见 registry-search.js 的 searchPlugins；
 *         elsewhere 是去掉筛选条件后能找到的条数，只在没有结果时需要。
 */
export function createResultList(list, createRow, isEnglish) {
  let result = { rows: [], exact: 0 }
  let shown = 0

  function hint(message) {
    const element = line('prow-hint', message)
    element.setAttribute('role', 'listitem')
    return element
  }

  function append(limit) {
    const end = Math.min(limit, result.rows.length)
    const fragment = document.createDocumentFragment()
    for (; shown < end; shown += 1) {
      if (shown === result.exact && shown > 0) {
        fragment.append(hint([isEnglish() ? 'Similar plugins that match only part of your search' : '以下插件比较接近，只符合一部分关键词']))
      }
      fragment.append(createRow(result.rows[shown], shown))
    }
    list.append(fragment)
  }

  /* 完整数据接手时前面的行不变，只往后补就行：全部重画会让屏幕跳走，图片也要重新加载。 */
  function startsWithShown(next) {
    const plain = ({ match = 'all', exact }) => match === 'all' && exact >= shown
    return shown > 0 && plain(result) && plain(next)
      && result.rows.slice(0, shown).every((plugin, index) => plugin.id === next.rows[index].id)
  }

  return {
    get shown() { return shown },
    get loaded() { return result.rows.length },
    get total() { return result.total ?? result.rows.length },
    show(next, limit) {
      const kept = startsWithShown(next) && shown <= limit
      result = next
      if (kept) { append(limit); return }
      shown = 0
      list.replaceChildren()
      if (!result.rows.length) { list.append(emptyState(result, isEnglish())); return }
      const reason = explanation(result, isEnglish())
      if (reason) list.append(hint(reason))
      append(limit)
    },
    /* 只补新行，已有的行、展开状态和图片都不动。 */
    more: append,
    /* 键盘和读屏用户接着读新行；不滚动，新行就在按钮原来的位置。 */
    focusRow(index) {
      const link = list.querySelectorAll('.prow .prow-name a')[index]
      if (link) link.focus({ preventScroll: true })
    },
  }
}

export function resultCount(result, english) {
  const similar = result.rows.length - result.exact
  const count = value => value.toLocaleString()
  if (!similar) return count(result.total ?? result.exact) + (english ? ' results' : ' 个结果')
  if (!result.exact) return count(similar) + (english ? ' similar results' : ' 个相近结果')
  return count(result.exact) + (english ? ' results, ' : ' 个结果，') + count(similar) + (english ? ' similar' : ' 个相近')
}
