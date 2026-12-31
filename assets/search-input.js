/* 停止输入这么久才搜索：连续打字时不逐键重排几万条结果。 */
const TYPING_DELAY = 100

/*
 * 监听搜索框。onType 在内容确定变化时立即调用，onSearch 在停顿后或按回车时调用。
 * 拼音还没选字时两者都不触发，否则每个拼音字母都会当成一次搜索并写进地址栏。
 * 返回的 cancel 供其他操作使用：它们会立刻刷新，不必再等这次停顿。
 */
export function listenToSearchInput(input, onType, onSearch) {
  let timer = 0
  const cancel = () => { clearTimeout(timer); timer = 0 }
  const typed = () => {
    cancel()
    onType(input.value.trim())
    timer = setTimeout(() => { timer = 0; onSearch() }, TYPING_DELAY)
  }
  input.addEventListener('compositionstart', cancel)
  input.addEventListener('compositionend', typed)
  input.addEventListener('input', event => { if (!event.isComposing) typed() })
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || !timer) return
    cancel()
    onSearch()
  })
  return { cancel }
}
