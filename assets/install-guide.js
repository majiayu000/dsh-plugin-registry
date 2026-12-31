/*
 * What to do to install one plugin, as plain data for the install dialog.
 *
 * Each step follows the DeepSeek Harness documentation and source at dsh-v0.4.0-rc.2
 * (29eacede, 2026-12-29), the version npm installs: apps/cli/reference, apps/desktop,
 * packages/boot/plugin-manager and the Plugins page in packages/client/ui-plugin-manager
 * (src/client/locales.ts has the labels). They read the same at dsh-v0.4.1-alpha.1 (c66d0951).
 */
import { parseInstallCommand } from './install-command.js'

export const PNPM_INSTALL_URL = 'https://pnpm.io/installation'

/** The source to paste into "Add plugin": the command's last argument without its shell quotes. */
export function installSource(plugin) {
  return parseInstallCommand(plugin.install)?.spec || ''
}

/** Plugins → Add plugin exists in the web and desktop apps, which share one plugin manager. */
function appSteps(english) {
  return english
    ? [
        'Open the Plugins page and choose “Add plugin”.',
        'Paste this source and choose “Install”.',
        'If it says install scripts need permission, choose “Allow these scripts and retry” only if you trust the source.',
        'Choose “Enable now” when it is installed. If it asks for a restart, restart DSH.',
      ]
    : [
        '打开「插件」页，点「添加插件」。',
        '粘贴这个来源，点「安装」。',
        '如果提示需要允许安装脚本，确认来源可信后再点「允许这些脚本并重试」。',
        '装好后点「立即启用」。如果提示要重启，就重启 DSH。',
      ]
}

function commandSteps(profile, english) {
  const buildScripts = english
    ? 'If it stops because build scripts were blocked, add the line it prints under allowBuilds in pnpm-workspace.yaml and run the command again.'
    : '如果提示构建脚本被拦下，把它给出的那一行加到 pnpm-workspace.yaml 的 allowBuilds 里，再执行一次命令。'
  if (profile === 'desktop') {
    return english
      ? [
          'Launch the desktop app once, then quit it fully.',
          'Run this command with the dsh that comes with the desktop app. A dsh installed from npm cannot change desktop plugins.',
          buildScripts,
          'Reopen the desktop app and confirm on the Plugins page that the plugin is enabled.',
        ]
      : [
          '先启动一次桌面版，再完全退出。',
          '用桌面版自带的 dsh 执行这条命令。从 npm 装的 dsh 改不了桌面版的插件。',
          buildScripts,
          '重新打开桌面版，在「插件」页确认它已启用。',
        ]
  }
  const web = profile === 'web'
  return english
    ? [
        'Make sure pnpm is installed; dsh uses it to install plugins.',
        'Copy this command, paste it into a terminal and press Enter. If you start DSH with npx and have no dsh command, write npx @deepseek-ai/dsh instead of the leading dsh.',
        buildScripts,
        web
          ? 'Restart DSH. The plugin is installed when it appears on the Plugins page.'
          : `Restart DSH. The plugin is installed when dsh plugin --profile ${profile} list shows it.`,
      ]
    : [
        '先确认电脑上装了 pnpm，dsh 要用它来装插件。',
        '复制这条命令，粘贴到终端，按回车。如果你平时用 npx 启动、没有 dsh 命令，就把开头的 dsh 换成 npx @deepseek-ai/dsh。',
        buildScripts,
        web
          ? '重启 DSH。「插件」页里能看到它，就是装好了。'
          : `重启 DSH。执行 dsh plugin --profile ${profile} list 能看到它，就是装好了。`,
      ]
}

function commandNote(profile, english) {
  if (profile === 'desktop') return english ? 'For the desktop app only.' : '只适用于桌面版。'
  if (profile === 'web') {
    return english
      ? 'Installs into the web version only. The desktop app does not see plugins installed this way.'
      : '只装到网页版。桌面版里看不到这样装的插件。'
  }
  return english ? `Installs into the ${profile} profile only.` : `只装到 ${profile} 这个 Profile。`
}

/**
 * The ways to install; `app` is null when the app cannot install into the plugin's
 * profile. The text to copy belongs to the second step of each way.
 */
export function installGuide(plugin, english = false) {
  const parsed = parseInstallCommand(plugin.install)
  const profile = parsed?.profile || plugin.profile || 'web'
  const app = (profile === 'web' || profile === 'desktop') && parsed
    ? {
        title: english ? 'In the app' : '在应用里添加',
        note: profile === 'desktop'
          ? (english ? 'For the desktop app.' : '适用于桌面版。')
          : (english
              ? 'Works in the web version and in the desktop app. The desktop app brings its own pnpm; for the web version, install pnpm first.'
              : '网页版和桌面版都可以。桌面版自带 pnpm，网页版要先在电脑上装好 pnpm。'),
        needsPnpm: profile === 'web',
        steps: appSteps(english),
      }
    : null
  return {
    app,
    command: {
      title: english ? 'With a command' : '用命令安装',
      note: commandNote(profile, english),
      needsPnpm: profile !== 'desktop',
      steps: commandSteps(profile, english),
    },
  }
}

export function desktopInstallNote(copied, english = false) {
  if (english) {
    return (copied ? 'Command copied. ' : '')
      + 'Choose one method. If you used Add plugin, skip the command. For CLI setup, launch Desktop once, quit fully and use only its bundled dsh. Reopen Desktop and confirm the plugin is enabled.'
  }
  return (copied ? '命令已复制。' : '')
    + '安装方式二选一。已在应用内添加插件就无需执行命令。若选择命令行，请先启动一次 Desktop，完全退出后仅用其自带的 dsh 执行。重新打开 Desktop，确认插件已启用。'
}
