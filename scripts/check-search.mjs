/*
 * 标准查询检查：在当前快照上跑一组真实用户会输入的词，核对应该出现的插件是否排在前面。
 * 依赖每几小时就变的真实数据，所以只在改搜索规则或 PR 检查时运行，不进 npm test 和定时同步。
 * 用法：npm run check:search            只看结论
 *       npm run check:search -- -v      同时打印每个词的前 10 名
 *       npm run check:search -- 微信     只看某个词的前 20 名，不做判断
 */
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const TOP = 10

/* expect：应出现在前 within 名的插件；min：至少命中几个（默认全部），少于它才算失败。
   known：看过结果后才放宽 min 的原因，每次运行都会列出来。不要为了通过而换掉预期。
   已被作者删除或下架的插件会跳过，不算失败。 */
export const STANDARD_QUERIES = [
  // 首页的五个预设词
  { q: '终端界面', preset: true, expect: ['ccch1mneyyy/dsh-TUI', 'Hilbert-beinghappy/seektty'] },
  { q: '通知', preset: true, expect: ['chromoany/dsh-notify-me', 'saya-ch/dsh-mobile', 'omdsh-dev/dsh-notification'], min: 2 },
  { q: '网页搜索', preset: true, expect: ['liustack/modsearch', 'anysearch-team/anysearch-dsh', 'anweat/dsh-web-search-pro'] },
  { q: '工作流', preset: true, expect: ['Minglink/dsh-jailbreak-workflow', 'xiaoso456/dsh-workflow-lite'] },
  { q: '记忆', preset: true, expect: ['vectorize-io/hindsight#coding-agents', 'vshulcz/deja-vu', 'omdsh-dev/dsh-mnemon', 'csyangwen/dsh-memory-evolve'], min: 3, known: 'dsh-memory-evolve 两个月没更新，质量分低，排在第 16 名左右' },
  // 单个需求词，中英文各自的说法
  { q: '图片识别', expect: ['liustack/modlens', 'ysr666/dsh-vision-router', 'Anionex/dsh-vision-toolkit'] },
  { q: '微信', expect: ['xmanrui/dsh-im', 'xcisxc29/dsh-wechat'] },
  { q: '飞书', expect: ['xmanrui/dsh-im', 'omdsh-dev/dsh-lark'] },
  { q: '深色主题', expect: ['Nwflower/dsh-claude-style', 'webkubor/dsh-bloom-theme', 'FeatherHunter/dsh-opencode-palette'], min: 2 },
  { q: '翻译', expect: ['UncleK/dsh-think-translate', 'tonyzdev/dsh-language-bridge'], min: 1, known: 'dsh-language-bridge 名称和简介都偏“多语言工作”，且星数低' },
  { q: '壁纸', expect: ['elysia395/dsh-wallpaper-engine'], within: 3 },
  { q: '余额', expect: ['MeteorNOX/DeepSeek-Balance-Whale-Widget'], within: 3 },
  { q: '插件市场', expect: ['dsh-market/dsh-market'], within: 3 },
  { q: 'mcp', expect: ['helloHub1212/dsh-windows-mcp'] },
  { q: 'wechat', expect: ['xcisxc29/dsh-wechat'], within: 3 },
  { q: 'web search', locale: 'en', expect: ['anysearch-team/anysearch-dsh', 'anweat/dsh-web-search-pro', 'liustack/modsearch'] },
  // 连写或整句的中文
  { q: '撤回消息', expect: ['Renzic-Stone/DSH-EasyRewrite', 'hg1048596-pixel/dsh-recall-unread', 'limbo947/dsh-recall-plugin'] },
  { q: '导出会话', expect: ['whyihaveyou/dsh-suite#plugin-session-export', 'DDDMUC/dsh-chat-export', 'beijingwahw/dsh-conv-export'], min: 2 },
  { q: '微信机器人', expect: ['xmanrui/dsh-im', 'xcisxc29/dsh-wechat'] },
  { q: '帮我把会话导出成 PDF', expect: ['beijingwahw/dsh-conv-export', 'beijingwahw/dsh-companion'], min: 1 },
  { q: '手机上远程控制', expect: ['liguobao/ds-harness-remote', 'uumit-ai/dsh-uumit-remote', 'shaobeichen/dsh-pocket', 'WNLUO/dsh-mobile-plugin', 'saya-ch/dsh-mobile'], min: 3 },
  { q: '任务完成后通知我', expect: ['chromoany/dsh-notify-me', 'omdsh-dev/dsh-notification', 'Oscar-Williams/dsh-deepcanary', 'whyihaveyou/dsh-suite#plugin-notify'], min: 1 },
  { q: '让它完成后给我发微信', expect: ['xmanrui/dsh-im', 'cryjkd/dsh-clawbot', 'Carl-5535/dsh-wechat-gateway', 'xcisxc29/dsh-wechat'], min: 1 },
  // 名称、链接和安装命令
  { q: 'dsh-tui', expect: ['ccch1mneyyy/dsh-TUI'], within: 1 },
  { q: 'bettersidebar', expect: ['omdsh-dev/DSH-better-sidebar'], within: 1 },
  { q: 'https://github.com/vectorize-io/hindsight', expect: ['vectorize-io/hindsight#coding-agents'], within: 1 },
  { q: 'dsh plugin --profile web add github:dsh-market/dsh-market', expect: ['dsh-market/dsh-market'], within: 1 },
  { q: 'hindsigth', expect: ['vectorize-io/hindsight#coding-agents'], within: 3 },
  // 以下三组是留出查询：预期只按原始数据的字面匹配和星数选定，没有参与权重调整。
  // 前两组暴露的共性问题已改进规则和词表，不再算独立验证。
  { q: '多智能体协作', expect: ['NanmiCoder/dsh-agent-teams', 'Burns1028/moa-plus'] },
  { q: '生成图片', expect: ['shanliuling/dsh-image-gen', 'dickpy/dsh-imagegen'] },
  { q: '桌宠', expect: ['PC2005-cloud/dsh-pet#dsh-pet', 'vlln/whale-girl'], min: 1, known: 'whale-girl 名字里没有 pet，排在第 13 名左右' },
  { q: '帮我做个 PPT', expect: ['op7418/dsh-guizang-design', 'STARDUSTLC666/dsh-ppt', 'cheso-ai-platform/dsh-cheso-design'] },
  { q: '代码审查', expect: ['hyhmrright/brooks-lint', 'MichengAI/dsh-code-review'] },
  { q: '朗读回复', expect: ['PolinniZhong/dsh-omi-voice', '1624318455/dsh-plugin-tts'] },
  { q: '费用统计', expect: ['Han-1413141/dsh-cost-meter', 'Ychris12138/dsh-usage-stats'] },
  { q: '定时任务', expect: ['titanwings/dsh-automation', 'MichengAI/dsh-automation'], min: 1, known: 'MichengAI 版名称是 automation，排在第 14 名左右' },
  { q: '钉钉', expect: ['xmanrui/dsh-im', 'DingTalk-Real-AI/dsh-dingtalk'] },
  { q: 'ssh', expect: ['caoyiwei850/dsh-ssh-ops', 'ZhangFengshun/dsh-remote-ssh'] },
  { q: 'git 面板', expect: ['xbzbing/dsh-git-panel', 'KannaKuron/dsh-ide-git'] },
  { q: '论文', expect: ['poco-ai/agentero-dsh-plugin', 'GGboya/dsh-paper-reader', 'Vncntvx/dsh-zotero'] },
  // 第二组留出
  { q: '音乐播放器', expect: ['kendu76/dsh-music-player', 'Aliboder/dsh-music-panel'] },
  { q: '股票行情', expect: ['Awu12277/dsh-stock-watch', 'SuCriss/dsh-leekbox'], min: 1, known: 'dsh-leekbox 星数低，被名称含 stock 的插件压过' },
  { q: '浏览器自动化', expect: ['Clizo1209/dsh-playwright-browser', 'tao1020/dsh-chrome-use'], min: 1, known: 'dsh-chrome-use 只写了 browser control，没写自动化' },
  { q: '推送到手机', expect: ['THEWOLFWALKER/dsh-notifier', 'pc439527/dsh-notify-bark'], min: 0, known: 'dsh-notifier 没写手机；dsh-notify-bark 只写了 iPhone' },
  { q: '数据库', expect: ['omdsh-dev/dsh-data-agent'] },
  { q: '备份', expect: ['xiajiajun516/dsh-config-manager', 'xiaoyuyu6420/dsh-backup'] },
  { q: '写小说', expect: ['LiPu-jpg/Openwrite', 'akira399/dsh-novel-writer'] },
  { q: '删除会话', expect: ['DDDMUC/dsh-delete-session', 'xohmai/dsh-session-delete'] },
  { q: '折叠思考过程', expect: ['a179-sanae/dsh-auto-collapse', 'rezon-aki/dsh-streamfold'] },
  { q: '插件自动更新', expect: ['InariNGT-Ofiicial/dsh-plugin-updates', 'CalmSun/dsh-aupdate'], min: 1, known: 'dsh-aupdate 写的是“定时更新器”' },
  // 第三组在规则定稿后才写，首次运行 5/10 达标、预期插件 11/20 进前列（旧规则 0/10、3/20），
  // 这才是对新词效果的可信估计；之后又补了几个词，所以现在的成绩会更高。
  { q: 'QQ机器人', expect: ['tencent-connect/dsh-qqbot', 'YUsaltyfish/dsh-onebot-qq'] },
  { q: '表情包', expect: ['yyh-001/dsh-expression', 'yyh-001/dsh-meme'], min: 1, known: 'dsh-meme 被判为重复条目，默认列表里已隐藏' },
  { q: '提示词管理', expect: ['master1Sun/dsh-prompt-library', 'errorcode7/dsh-prompt-manager'] },
  { q: '操作电脑', expect: ['Yu-tao-Li/dsh-computer-use-win', 'Anionex/dsh-computer-use', 'LJL454/dsh-computer-use'] },
  { q: '流程图', expect: ['GongYuanCaiJi/dsh-archify', 'MrmoLabs/dsh-mermaid'] },
  { q: '多账号切换', expect: ['iJetLi/dsh-providers-hub', 'XDTrees/dsh-xdpool'], min: 0, known: '两个插件都没写“切换”' },
  { q: '视频剪辑', expect: ['ChatCut-Inc/agent-plugin', 'fourzkw/dsh-drawai'] },
  { q: 'markdown editor', locale: 'en', expect: ['Roland0511/dsh-marktext', 'zuorn/Tydora'] },
  { q: '收发邮件', expect: ['STARDUSTLC666/dsh-email'] },
  { q: '字体大小', expect: ['lohana20061023-29/dsh-font-probe', 'LyaxZ/dsh-fonttune'] },
]

const args = process.argv.slice(2)
const verbose = args.includes('-v')
const assetsAt = args.indexOf('--assets')
// 供调整规则前后对比：指向另一份代码的 assets 目录
const assets = assetsAt === -1 ? new URL('../assets/', import.meta.url) : pathToFileURL(resolve(args[assetsAt + 1]) + '/')
const adhoc = args.filter((arg, index) => arg !== '-v' && arg !== '--assets' && (assetsAt === -1 || index !== assetsAt + 1))

const search = await import(new URL('registry-search.js', assets))
const { partitionListing } = await import(new URL('listing-quality.js', assets))
const registry = JSON.parse(await readFile(new URL('../public/data/plugins.json', import.meta.url), 'utf8'))
const { standard } = partitionListing(registry.plugins)
const byId = new Set(registry.plugins.map(plugin => plugin.id))

// 旧代码没有 searchContext，用当时页面里的拼法代替
const contextFor = locale => search.searchContext
  ? plugin => search.searchContext(plugin, registry.categories)
  : plugin => [plugin.id, plugin.description?.[locale] || plugin.description?.zh || plugin.description?.en || '', plugin.owner,
    registry.categories[plugin.category]?.[locale] || plugin.category, plugin.language || '', (plugin.topics || []).join(' '), plugin.packageName || '', plugin.profile || ''].join(' ')
const indexes = new Map()
function run(q, locale = 'zh') {
  if (!indexes.has(locale)) indexes.set(locale, search.createPluginSearchIndex(standard, contextFor(locale)))
  const index = indexes.get(locale)
  const started = performance.now()
  const result = search.searchPlugins ? search.searchPlugins(index, { query: q }) : { plugins: search.filterPluginSearchIndex(index, { query: q }) }
  return { ...result, ms: performance.now() - started }
}
const line = (plugin, rank) => `      ${String(rank + 1).padStart(2)}  ${plugin.id}  ★${plugin.stars}`

if (adhoc.length) {
  for (const q of adhoc) {
    const { plugins, match } = run(q)
    console.log(`\n${q} → ${plugins.length} 条${match === 'similar' ? '（相近结果）' : ''}`)
    plugins.slice(0, 20).forEach((plugin, rank) => console.log(line(plugin, rank)))
  }
} else {
  run('dsh')
  let failures = 0
  const shortfalls = []
  for (const { q, expect, preset, locale, within = TOP, min, known } of STANDARD_QUERIES) {
    const { plugins, ms, match } = run(q, locale)
    const live = expect.filter(id => byId.has(id))
    const needed = Math.min(min ?? live.length, live.length)
    const ranks = live.map(id => plugins.findIndex(plugin => plugin.id === id) + 1)
    const hits = ranks.filter(rank => rank > 0 && rank <= within).length
    const ok = hits >= needed
    if (!ok) failures += 1
    else if (known && hits < live.length) shortfalls.push(`${q}：${known}`)
    console.log(`  ${!ok ? '✗' : known && hits < live.length ? '△' : '✓'} ${preset ? '[预设] ' : ''}${q} → ${plugins.length} 条${match === 'similar' ? '（相近）' : ''}，${ms.toFixed(0)} ms，前 ${within} 名命中 ${hits}/${live.length}（需 ${needed}）`
      + `  ${live.map((id, i) => `${id.split('/')[1]} #${ranks[i] || '—'}`).join('，')}`)
    if (verbose) plugins.slice(0, TOP).forEach((plugin, rank) => console.log(line(plugin, rank)))
  }
  if (shortfalls.length) console.log(`\n△ ${shortfalls.length} 个查询没有完全达到最初的预期，已放宽：\n  ${shortfalls.join('\n  ')}`)
  console.log(failures ? `\n${failures}/${STANDARD_QUERIES.length} 个标准查询失败。` : `\n${STANDARD_QUERIES.length} 个标准查询没有失败，其中 ${STANDARD_QUERIES.length - shortfalls.length} 个完全达到预期。`)
  if (failures) process.exitCode = 1
}
