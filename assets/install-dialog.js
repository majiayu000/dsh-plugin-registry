/* The install dialog. The steps come from install-guide.js, the notices from plugin-notices.js. */
import { copyWithFeedback } from './clipboard.js'
import { noticesMarkup } from './detail-view.js'
import { githubSpecIsPinned, parseInstallCommand } from './install-command.js'
import { desktopInstallNote, installGuide, installSource, PNPM_INSTALL_URL } from './install-guide.js'
import { escapeHtml, manifestLabel, manifestShapeValidated } from './plugin-markup.js'
import { installNotices, verifiedCommit } from './plugin-notices.js'
import { trackPluginEvent } from './track.js'

let active = null

function evidenceText(plugin, english) {
  if (!manifestShapeValidated(plugin)) {
    return english
      ? 'This command came from the community catalog. The registry did not check the repository manifest or confirm that the command installs successfully.'
      : '这条命令来自社区目录；本站没有检查仓库 Manifest，也没有确认命令能够成功安装。'
  }
  if (plugin.verification?.patch === 'exists') {
    return english
      ? 'The plugin’s package.json matched dsh.bundle and the referenced patch file existed at synchronization time. Installation was not run or tested.'
      : '同步时，插件目录的 package.json 符合 dsh.bundle 格式，且引用的 Patch 文件存在；本站没有运行或测试安装。'
  }
  return english
    ? 'The plugin’s package.json matched dsh.bundle, but the referenced patch file was not confirmed. Installation was not run or tested.'
    : '插件目录的 package.json 符合 dsh.bundle 格式，但引用的 Patch 文件尚未确认；本站没有运行或测试安装。'
}

function commitMarkup(plugin, english) {
  const commit = verifiedCommit(plugin)
  if (!commit) return ''
  const url = `https://github.com/${String(plugin.id).split('#')[0]}/commit/${commit}`
  const pinned = githubSpecIsPinned(parseInstallCommand(plugin.install)?.spec, commit, plugin.url)
  return `<p class="install-dialog-commit">${english ? 'Checked commit: ' : '检查的提交：'}<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${commit.slice(0, 7)}</a>`
    + (pinned ? (english ? '. The command installs exactly this commit, whatever the author pushes later.' : '。命令只会安装这次提交，作者之后再推送也不受影响。') : (english ? '.' : '。'))
    + '</p>'
}

function copyBox({ prompt, text, textAttribute, buttonAttribute, label, primary }) {
  return `<div class="install-dialog-command">${prompt ? '<span>$</span>' : ''}<code ${textAttribute}>${escapeHtml(text)}</code></div>`
    + `<button class="btn${primary ? ' btn-primary' : ''} install-dialog-copy" type="button" ${buttonAttribute}>${label}</button>`
}

function pnpmLink(method, english) {
  if (!method.needsPnpm) return ''
  return ` <a href="${PNPM_INSTALL_URL}" target="_blank" rel="noopener">${english ? 'How to install pnpm' : 'pnpm 安装说明'}</a>`
}

function methodMarkup(method, box, { inNote = '', inFirstStep = '' }) {
  const steps = method.steps.map((step, index) => `<li><span>${index + 1}</span><div><p>${escapeHtml(step)}${index === 0 ? inFirstStep : ''}</p>${index === 1 ? box : ''}</div></li>`).join('')
  return `<section class="install-method"><h3>${escapeHtml(method.title)}</h3><p class="install-method-note">${escapeHtml(method.note)}${inNote}</p><ol class="install-steps">${steps}</ol></section>`
}

function bodyMarkup(plugin, { english, harnessVersion }) {
  const guide = installGuide(plugin, english)
  const notices = installNotices(plugin, { english, harnessVersion })
  return (notices.length ? `<ul class="notices" data-install-notices>${noticesMarkup(notices)}</ul>` : '')
    + (guide.app ? methodMarkup(guide.app, copyBox({
        text: installSource(plugin), textAttribute: 'data-install-source', buttonAttribute: 'data-install-copy-source',
        label: english ? 'Copy source' : '复制来源',
      }), { inNote: pnpmLink(guide.app, english) }) : '')
    + methodMarkup(guide.command, copyBox({
        prompt: true, text: plugin.install, textAttribute: 'data-install-command', buttonAttribute: 'data-install-copy',
        label: english ? 'Copy install command' : '复制安装命令', primary: true,
      }) + '<p class="install-dialog-status" data-install-status aria-live="polite"></p>', { inFirstStep: pnpmLink(guide.command, english) })
    + `<aside class="install-dialog-evidence" data-install-evidence><b>${escapeHtml(manifestLabel(plugin, english))}</b><p>${evidenceText(plugin, english)}</p>${commitMarkup(plugin, english)}</aside>`
    + `<aside class="install-dialog-safety"><b>${english ? 'Registry boundary' : '本站验证边界'}</b><p>${english
      ? 'Plugins are third-party code and run with your permissions. This registry does not audit plugin security or test installation. Review the repository first.'
      : '插件是第三方代码，会以你的权限运行。本站不审计插件安全性，也不测试实际安装；安装前请先检查仓库。'}</p></aside>`
    + `<footer class="install-dialog-links"><a data-install-repo href="${escapeHtml(plugin.url)}" target="_blank" rel="noopener">${english ? 'Review GitHub source' : '查看 GitHub 源码'}</a><a href="https://github.com/deepseek-ai/deepseek-harness" target="_blank" rel="noopener">${english ? 'Need DeepSeek Harness?' : '还没安装 DeepSeek Harness？'}</a></footer>`
}

async function copyFrom(dialog, button, english) {
  const plugin = active
  const command = button.hasAttribute('data-install-copy')
  const status = dialog.querySelector('[data-install-status]')
  const copied = await copyWithFeedback(button, command ? plugin.install : installSource(plugin), english)
  if (copied) trackPluginEvent(plugin.id, 'copy')
  if (active !== plugin || !command) return
  if (!copied) status.textContent = english ? 'Copy failed. Select the command above and copy it manually.' : '复制失败，请选中上方命令手动复制。'
  else if (plugin.profile === 'desktop') status.textContent = desktopInstallNote(true, english)
  else status.textContent = english ? 'Command copied. The plugin is not installed yet. Switch to your terminal, paste the command, and press Enter.' : '命令已复制，插件尚未安装。请切换到终端，粘贴命令并按 Enter。'
}

function ensureDialog(english) {
  const existing = document.getElementById('install-dialog')
  if (existing) return existing
  const dialog = document.createElement('dialog')
  dialog.id = 'install-dialog'
  dialog.className = 'install-dialog'
  dialog.setAttribute('aria-labelledby', 'install-dialog-title')
  dialog.innerHTML = '<div class="install-dialog-card">'
    + '<header class="install-dialog-head"><div><span class="install-dialog-kicker">DSH PLUGIN INSTALL</span><h2 id="install-dialog-title" tabindex="-1" data-dyn autofocus></h2></div>'
    + `<button class="install-dialog-close" type="button" data-install-close aria-label="${english ? 'Close install guide' : '关闭安装说明'}">×</button></header>`
    + '<div data-install-body data-dyn></div></div>'
  document.body.appendChild(dialog)
  dialog.addEventListener('click', event => {
    const copy = event.target.closest('[data-install-copy], [data-install-copy-source]')
    if (copy && active) copyFrom(dialog, copy, english)
    else if (active && event.target.closest('[data-install-repo]')) trackPluginEvent(active.id, 'outbound')
    else if (event.target === dialog || event.target.closest('[data-install-close]')) dialog.close()
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    document.documentElement.classList.remove('modal-open')
    active = null
  })
  return dialog
}

/** The browser returns focus on close to whatever had it here, so callers must not disable their button first. */
export function openInstallDialog(plugin, { english = false, harnessVersion = '' } = {}) {
  active = plugin
  const dialog = ensureDialog(english)
  dialog.querySelector('#install-dialog-title').textContent = manifestShapeValidated(plugin)
    ? (english ? `How to install ${plugin.name}` : `安装 ${plugin.name} 的步骤`)
    : (english ? `Install information for ${plugin.name}` : `${plugin.name} 的安装信息`)
  dialog.querySelector('[data-install-body]').innerHTML = bodyMarkup(plugin, { english, harnessVersion })
  document.documentElement.classList.add('modal-open')
  if (!dialog.open) dialog.showModal()
}
