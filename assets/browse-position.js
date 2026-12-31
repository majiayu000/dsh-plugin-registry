/* 列表展开到多少条、停在哪一行，记在这条浏览记录里：从详情页返回或刷新后回到原处。
   筛选条件本身在地址栏，不在这里。
   屏幕外的行高是估算的（content-visibility），scrollY 换算不回同一行，所以记行号和它离视口顶部的距离。 */
export function savedPosition() {
  const browse = history.state && history.state.browse
  if (!browse || !(browse.limit > 0)) return null
  const saved = { ...browse, moved: false }
  // 数据还在加载时用户已经自己动了，就不要再把页面拉走。
  for (const type of ['wheel', 'pointerdown', 'keydown', 'click']) window.addEventListener(type, () => { saved.moved = true }, { once: true, passive: true })
  return saved
}

export function rememberPosition(rows, limit) {
  let row = 0
  while (row < rows.length - 1 && rows[row].getBoundingClientRect().bottom <= 0) row += 1
  const top = rows.length ? Math.round(rows[row].getBoundingClientRect().top) : 0
  history.replaceState({ ...history.state, browse: { limit, row, top } }, '')
}

export function restoreScroll(rows, saved) {
  const target = rows[saved.row]
  if (!target || saved.moved) return
  // 滚到附近后，上方的行才陆续量出真实高度，位置会跟着变，所以连续几帧重新对齐。
  let frames = 12
  const align = () => {
    if (saved.moved) return
    window.scrollBy({ top: target.getBoundingClientRect().top - saved.top, behavior: 'instant' })
    if ((frames -= 1) > 0) requestAnimationFrame(align)
  }
  align()
}
