/* Harness Registry — zh-CN / en-US runtime translation.
   Pages ship Chinese text. For English readers each text is replaced as a whole:
   data-en on its element wins, then an exact entry in this dictionary, then a
   pattern for texts with numbers. Anything else stays as written; never translate
   words inside a sentence, that is what produced half-English lines. */
export const i18n = (function () {
  'use strict';

  var en = {
    "为什么插件还没有被收录？": "Why is my plugin not listed?",
    "收录与安装常见问题": "Listing and installation FAQ",
    "同步故障与支持": "Sync failures and support",
    "DSH Desk 安装与常见问题": "DSH Desk setup and FAQ",
    "只有 Topic，没有安装命令": "Topic present, but no install command",
    "dsh-plugin 是发现入口。还要有有效的 dsh.bundle.patch 和对应文件；仅有关联信号的候选仓库不会进入默认可安装列表。补齐最低 Manifest 契约后再检查。": "The dsh-plugin topic makes a repository discoverable. An installable entry also needs a valid dsh.bundle.patch and its referenced file. Related candidates are excluded from the default installable list until that contract is met.",
    "Patch 检查失败": "Patch validation failed",
    "路径必须以 ./ 开头、相对当前包，不能使用绝对路径或通过 .. 越界；文件要提交到仓库，内容必须是顶层 YAML 数组。最小空 Patch 是 []，不是 {}。子包还需在根 package.json 的 dsh.bundles 中列出。": "The patch path must start with ./, stay within the package, and reference a committed file. Its contents must be a top-level YAML array: the minimal empty patch is [], not {}. List subpackages in dsh.bundles in the root package.json.",
    "本地通过，网页检查却失败": "Local checks pass, but the web check fails",
    "网页读的是 GitHub 已推送的文件，不是磁盘上的改动。先确认 owner/repo 和提交。网页检查器检查根包；子包用下面的本地命令指向实际声明 bundle 的包目录。浏览器使用匿名 GitHub API，限流时可稍后重试。本地通过不等于新快照已发布。": "The web checker reads pushed GitHub files, not local edits. Confirm owner/repo and the commit. It checks the root package; use the local command below against a subpackage declaring the bundle. The browser uses anonymous GitHub API requests, so retry later if rate-limited. A local pass does not publish a registry snapshot.",
    "所有条件满足，列表仍没更新": "All checks pass, but the listing is missing",
    "数据每天自动同步数次，两次之间通常隔几个小时，偶尔更久。请在插件库首页核对上次更新时间；页面提示数据过期时，不要把旧列表当作最新结果。可在现有同步 Issue 中查看故障，或提交脱敏的仓库地址与检查结果。": "Data syncs several times a day, usually a few hours apart and occasionally longer. Check the last update time on the homepage. When the page reports stale data, do not treat the old list as current. Check existing sync issues for failures, or report the public repository URL and redacted check results.",
    "已确认 Manifest，就是安全插件吗？": "Does manifest verification mean a plugin is safe?",
    "不是。本目录不运行插件代码，也不验证安装后的行为。安装前仍需检查源码、依赖和权限。DSH Desk 用户通过 Plugins… 进入桌面审查流程；目录验证不等于进入桌面的可信目录。": "No. The registry does not run plugin code or validate post-install behavior. Review source, dependencies, and permissions before installing. DSH Desk users enter the desktop review flow through Plugins…; registry verification does not add a plugin to the desktop trusted catalog.",
    '跳到主要内容': 'Skip to main content', '主要导航': 'Primary navigation',
    '跳到插件列表': 'Skip to plugin list', '插件列表': 'Plugin list', '在 GitHub 上查看本项目': 'View this project on GitHub',
    '统计 — DeepSeek Harness Plugin Registry': 'Stats — DeepSeek Harness Plugin Registry',
    '插件详情 — DeepSeek Harness Plugin Registry': 'Plugin Details — DeepSeek Harness Plugin Registry',
    '发布插件 — DeepSeek Harness Plugin Registry': 'Publish Plugin — DeepSeek Harness Plugin Registry',
    '收录规范 — DeepSeek Harness Plugin Registry': 'Listing Policy — DeepSeek Harness Plugin Registry',
    '页面未找到 — DeepSeek Harness Plugin Registry': 'Page Not Found — DeepSeek Harness Plugin Registry',
    '在 Harness 的发现页浏览这些插件': 'Browse these plugins inside Harness',
    '在「插件」中启用「自定义插件索引」，进入「发现」，选择「添加索引源」，粘贴下方地址。': 'Enable Custom plugin indexes under Plugins, open Discover, choose Add index source, and paste the URL below.',
    '此索引包含可固定到已核对提交的 Web 插件；其他来源仍可在网站浏览。安装前由 Harness 显示来源并请求确认。': 'This index includes Web plugins pinned to checked commits. Browse other sources on this website. Harness shows the source and asks for confirmation before installing.',
    'Harness 插件索引': 'Harness plugin index',
    '浏览插件': 'Browse', '发布': 'Publish', '统计': 'Stats', '规范': 'Policy', '返回插件列表': 'Back to plugins',
    '发布你的插件': 'Publish your plugin', '收录规范': 'Listing policy', 'API 文档': 'API docs',
    'DeepSeek Harness': 'DeepSeek Harness', '注册表 JSON': 'Registry JSON', '返回插件库': 'Back to registry',
    '给 Harness 装上能力。': 'Give Harness new capabilities.',
    '社区目录与 GitHub 自动发现的插件都在这里。可安装条目会校验 dsh.bundle；GitHub 安装命令在有 verifiedCommit 时会钉到该 commit。': 'Community catalog and GitHub-discovered plugins in one place. Installable entries are checked for dsh.bundle; a GitHub install command pins that commit when a verifiedCommit exists.',
    '描述你想让 Harness 做什么…': 'Describe what you want Harness to do…',
    '试试': 'Try', '终端界面': 'Terminal UI', '消息通知': 'Notifications', '网页搜索': 'Web search', '工作流': 'Workflows', '记忆': 'Memory',
    '搜索插件': 'Search plugins', '清除筛选': 'Clear filters', '智能推荐（质量 + 维护 + 信任）': 'Recommended (quality, upkeep, trust)',
    '收录插件': 'Plugins', '可浏览仓库': 'Browsable repositories', '可安装插件': 'Installable plugins', '全部': 'All', '工具': 'Tools', '检索': 'Retrieval', '路由': 'Routing', '评测': 'Evaluation',
    '安全': 'Security', '调试': 'Debugging', '集成': 'Integrations', '性能': 'Performance', '数据': 'Data',
    '按最近更新': 'Recently updated',
    '全部插件': 'All plugins', '插件与候选仓库': 'Plugins and candidate repositories', '插件': 'Plugins', '官方': 'Official', '安装': 'Install', '已复制 ✓': 'Copied ✓',
    '没有匹配的插件 —— 试试换个关键词，或': 'No matching plugins — try another keyword, or ',
    '自己发布一个': 'publish your own',
    'Registry 的脉搏。': 'The pulse of the registry.',
    'Stats · 公开数据': 'Stats · Public data', '分类分布': 'Category distribution', '插件榜': 'Plugin ranking',
    '作者榜': 'Author ranking',
    '插件数': 'Plugins', '作者': 'Author', '复制安装命令': 'Copy install command', '安装步骤': 'Install steps', '复制命令': 'Copy command', '收藏': 'Favorite',
    '插件信息': 'Plugin information', '权限': 'Permissions', '依赖': 'Dependencies',
    '它能做什么': 'What it does', '维护者': 'Maintainer', '本周': 'This week', '信息': 'Information', '最近更新': 'Last updated', '仓库': 'Repository', '当前': 'Current', '运行时': 'Runtime', '协议': 'Protocol',
    '冲突': 'Conflicts',
    '需确认': 'Confirmation required', '敏感': 'Sensitive',
    '提交审核': 'Submit for review', '分类': 'Category', '文件读取': 'File read', '插件作者': 'Plugin authors', '自动发现': 'Auto-discovered', 'Manifest 检查通过': 'Manifest checks passed', '全部来源': 'All sources', '默认列表插件': 'Plugins in default list', '列表范围': 'Listing scope', '默认列表（隐藏低信号）': 'Default list (low-signal hidden)', '全部条目（含低信号）': 'All entries (incl. low-signal)', '仅低信号条目': 'Low-signal entries only', '低信号条目': 'Low-signal entry', '可安装，但来自批量发布且自身没有 Star、Fork 或 Release，或与另一条目是同一提交 / 同名同简介的副本。默认列表隐藏，选择「全部条目」即可浏览，详情页与安装命令不变；获得 Star、Fork 或 Release 后自动回到默认列表。': 'Installable, but either published in bulk with no stars, forks, or release of its own, or a copy of another entry at the same commit or with the same name and description. Hidden from the default list; choose All entries to browse it. Its detail page and install command are unchanged, and a star, fork, or release returns it to the default list.', '默认列表隐藏低信号条目，统计只计默认列表。': 'The default list hides low-signal entries; these stats count the default list only.', '插件来源': 'Plugin source', '社区目录': 'Community catalog', 'GitHub 自动发现': 'GitHub discovery',
    'Manifest 状态': 'Manifest status', '全部 Manifest 状态': 'All Manifest statuses', '格式检查通过': 'Format checked', '未检查': 'Not checked',
    '排序方式': 'Sort order', 'Manifest 检查通过优先': 'Manifest checks passed first', '按最近收录': 'Recently listed',
    '按 Stars（已收录优先）': 'By Stars (listed first)', '按 Stars（含候选仓库）': 'By Stars (including candidates)', '按 Stars': 'By Stars', '按 Forks': 'By Forks',
    '全部语言': 'All languages', '编程语言': 'Programming language', '语言数据待同步': 'Language data pending',
    '插件数据暂时无法加载，请稍后重试。': 'Plugin data is temporarily unavailable. Please try again later.',
    '插件数据暂时无法加载。': 'Plugin data is temporarily unavailable.', '社区目录收录': 'Community catalog', '查看 GitHub': 'View on GitHub', '验证范围': 'Verification scope', '正在加载…': 'Loading…', 'Patch 文件': 'Patch file', '包名': 'Package', '社区数据': 'Community data',
    '来源': 'Source', '安装测试': 'Installation test', '未执行': 'Not performed', '它能做什么': 'What it does', '安装前请确认': 'Before installing', '校验 Commit': 'Verified commit',
    '来源：GitHub 自动发现': 'Source: GitHub discovery', '来源：X 推荐': 'Source: X recommendation', '特别收录': 'Special listing',
    '查看 GitHub 仓库中的 README、依赖和额外配置。': 'Review the README, dependencies, and additional setup in the GitHub repository.',
    '本站不审计插件安全性，也没有执行安装测试。': 'This registry does not audit plugin security or perform installation tests.',
    '本站收录': 'Listed here', '同类插件': 'Similar plugins', '报告条目信息问题 ↗': 'Report listing data ↗',
    '插件数据加载失败': 'Unable to load plugin data', '没有找到这个插件': 'Plugin not found',
    '没有找到这个插件。': 'Plugin not found.', '它可能已经从目录中移除，或者你访问的网址有误。': 'It may have been removed from the directory, or the URL may be incorrect.', '返回插件目录': 'Back to plugin directory',
    '数据来自社区目录与 GitHub dsh-plugin Topic。这里不制造下载量或评分，只展示可以被验证的公开指标。': 'Data comes from the community catalog and the GitHub dsh-plugin topic. No fabricated installs or ratings — only verifiable public metrics.',
    '已收录仓库合计': 'Across listed repositories', '可安装插件': 'Installable plugins', '公开列表条目': 'Public listing entries', '仅已收录条目 · 按 owner 去重': 'Listed entries only · unique owners',
    '格式检查通过': 'Format checked', 'dsh.bundle 声明格式有效': 'Valid dsh.bundle declarations', '公开列表中的数据来源': 'Data sources in the public list', '按公开列表条目数量': 'By public listing entries',
    '来源构成': 'Source composition', '已隔离': 'Quarantined', '数据生成于：': 'Generated: ', '按收录插件的 Stars 合计': 'Total Stars across listed plugins',
    '每天自动同步数次': 'Synced several times a day', '预发布版本 · 数据每天自动同步数次': 'Preview · data synced several times a day',
    '让你的插件被收录。': 'Get your plugin listed.',
    '符合条件的公开仓库会自动收录，不需要提交。先在这里检查；想让维护者看一眼时，再补充资料并提交审核。': 'Eligible public repositories are listed automatically, with no submission needed. Check yours here first, then add details and submit only if you want a maintainer to look at it.',
      '预发布版本': 'Pre-release',
      '数据刚刚更新': 'Data updated just now',
    '站内审核提交流程': 'On-site review submission flow', '补充资料': 'Add details', '审核所需信息': 'Review information', '站内提交': 'Submit here', '无需跳转': 'No redirect', '跟踪审核': 'Track review', '公开 Issue': 'Public issue',
    '检查仓库': 'Check repository', '公开元数据': 'Public metadata', '检查结果': 'Check results', 'GitHub 审核': 'GitHub review', '这个仓库里已收录的插件': 'Listed plugins from this repository', '自动发现要求根目录 package.json 声明 dsh.bundle。': 'Auto-discovery requires dsh.bundle in the root package.json.',
    '自动发现要求根目录或子包 package.json 声明 dsh.bundle，且 patch 是顶层 YAML 数组（允许空数组）。': 'Auto-discovery requires dsh.bundle in the root or a subpackage package.json, and the patch must be a top-level YAML array (empty arrays are allowed).',
    'Topic。': 'topic.', '查看完整收录规范': 'View the full listing policy',
    '查看提交队列': 'View submission queue',
    '站内提交，GitHub 留痕': 'Submit here, track on GitHub', '表单会把预检和作者资料整理成公开审核工单，并自动通知维护者。': 'The form turns checks and author details into a public review issue and notifies the maintainer.',
    '检查插件仓库': 'Check a plugin repository', '先看仓库是否符合收录条件、是否已经收录。没通过的项目会说明原因；提交审核是可选的。': 'See whether the repository meets the listing requirements and whether it is already listed. Failed checks explain why. Submitting for review is optional.',
    'GitHub 仓库': 'GitHub repository', '公开仓库存在': 'Public repository exists', '包含 dsh-plugin Topic': 'Includes the dsh-plugin topic',
    '声明有效的 dsh.bundle': 'Declares a valid dsh.bundle', 'Patch 文件是顶层 YAML 数组': 'Patch file is a top-level YAML array', '仓库未归档且不是 Fork': 'Repository is unarchived and not a fork',
    '例如：owner/repo': 'Example: owner/repository', '自动发现检查结果': 'Auto-discovery check results', '待检查': 'Pending', '通过': 'Passed', '未通过': 'Failed',
    '提交到 GitHub': 'Submit to GitHub', '条目信息有误？': 'Something wrong with a listing? ',
    '补充审核资料': 'Add review details', 'GitHub 用户名': 'GitHub username', '会公开写在审核记录里，方便维护者联系你。': 'Shown in the public review record so maintainers can reach you.', '插件简介': 'Plugin summary', '补充说明': 'Additional notes', '可选': 'optional', '至少 20 个字符': '20 characters minimum',
      'owner/repo 或 GitHub URL': 'owner/repo or GitHub URL',
      '例如：octocat': 'e.g. octocat',
      '/300 · 至少 20 个字符': '/300 · 20 characters minimum',
      '用一两句话说明插件解决什么问题、提供什么能力。': 'In one or two sentences, explain the problem and capability.',
      '可以补充已知限制、迁移说明或希望审核者重点关注的内容。': 'Add known limitations, migration notes, or anything reviewers should focus on.',
    '我是该仓库的所有者或主要维护者，并有权提交收录。': 'I own or substantially maintain this repository and am authorized to submit it.', '我理解仓库地址、简介和补充说明会公开进入 GitHub 审核 Issue。': 'I understand that the repository, summary, and notes will appear in a public GitHub review issue.',
    '由 Cloudflare Turnstile 保护，验证结果不会公开。': 'Protected by Cloudflare Turnstile. Verification results are not public.', '改用 GitHub 提交 ↗': 'Use GitHub instead ↗', '已进入审核队列': 'Added to the review queue', '查看公开审核记录 ↗': 'View public review record ↗',
    '正在连接站内审核通道…': 'Connecting to the on-site review channel…',
    '发布前准备': 'Before you submit', '审核会怎样进行': 'How review works', '系统创建公开审核 Issue，并指派维护者。': 'The system creates a public review issue and assigns the maintainer.', '预检结果、作者说明和反馈集中记录。': 'Pre-checks, author context, and feedback stay together.', '需要调整时，在同一条审核记录中跟进。': 'Follow up in the same review record when changes are needed.', '符合收录契约后，由目录同步任务更新列表。': 'Once the listing contract is met, the sync job updates the directory.', '备用 GitHub 提交通道': 'GitHub fallback channel',
    '从 GitHub 安装会拉取源码，不是构建产物。TypeScript 包需要自包含的': 'Installing from GitHub fetches source code, not a build. TypeScript packages need a self-contained',
    '脚本；用户可能还要在 profile 的': 'script. Users may also need to open the profile\'s', '里允许': 'and set',
    '。更稳妥的方式是发布到 npm，或让用户安装': '. It is safer to publish to npm or to have users install', '。': '.',
    '官方打包说明：': 'Official packaging guide: ',
    '浏览 GitHub Topic': 'Browse GitHub topic', '检查中…': 'Checking…', '重新检查': 'Check again',
    '想收录同一仓库里的其他子包？': 'Want to list another package from the same repository? ', '加载更多': 'Load more',
    '收录 · 本站规则': 'Listing · Registry policy', '怎样进入可安装列表。': 'How plugins enter the installable registry.',
    '这里说明 Harness Registry 自己执行的发现、验证和治理规则。本页就是本站完整规范，所有入口均在站内完成。': 'This page documents the discovery, verification, and governance rules enforced by Harness Registry. This is the complete policy, and every entry point stays within this site.',
    '自动收录条件': 'Automatic listing requirements', '仓库必须同时满足以下条件，才能进入可安装插件列表；缺少有效 dsh.bundle、但具有额外 DSH 关联信号的候选仓库仍会公开展示并标注状态。': 'A repository must meet every requirement below to enter the installable plugin list. Candidates without a valid dsh.bundle remain visible only when they provide an additional DSH relevance signal.',
    '仓库必须同时满足以下条件，才能进入可安装插件列表。缺少有效 dsh.bundle、但具有额外 DSH 关联信号的候选仓库不会出现在默认列表里，只在筛选「缺少有效 dsh.bundle」时展示，且不提供安装命令。': 'A repository must meet every requirement below to enter the installable plugin list. Candidates without a valid dsh.bundle stay out of the default list; they appear only when filtering for a missing dsh.bundle, and they do not get an install command.',
    '公开且可访问': 'Public and accessible', '同步任务必须能读取仓库元数据和根目录 package.json。': 'The sync job must be able to read repository metadata and the root package.json.',
    '已归档仓库和 Fork 不会被本站收录。': 'Archived repositories and forks are not listed.',
    '带有发现标记': 'Discovery marker present', '仓库需声明': 'The repository must declare the', 'Topic，供定时任务发现。': 'topic so that the scheduled job can find it.', '候选相关性明确': 'Candidate relevance established', '缺少有效 bundle 时，仓库名称、简介或额外 Topic 必须还能表明它与 DSH 有关；仅有发现 Topic 的仓库不会展示。': 'Without a valid bundle, the repository name, description, or an additional topic must still establish a DSH connection. The discovery topic alone is not enough for display.',
    '声明可安装 bundle': 'Installable bundle declared', 'Manifest 与 Patch 已确认': 'Manifest and patch confirmed', '自动发现，根目录 bundle 格式有效，且引用的 Patch 文件存在；可进入可安装列表。': 'Automatically discovered with a valid root bundle and an existing referenced patch file; eligible for the installable list.',
    'package.json 的': 'In package.json,',
    '必须是安全的相对路径；引用文件必须存在，且必须是顶层 YAML 数组（允许空数组）。精选条目在能够检查时使用同一套契约。': 'must be a safe relative path; the referenced file must exist and be a top-level YAML array (empty arrays are allowed). Curated entries use the same contract when they can be checked.',
    '状态符合要求': 'Repository status eligible',
    'Manifest 最低契约': 'Minimum manifest contract', 'patch 路径不能是绝对路径，也不能通过': 'The patch path must not be absolute or use', '跳出仓库目录。对应文件需要随仓库一同维护。': 'to leave the repository. Keep the referenced file in the repository.', '本站显示的状态': 'Statuses shown by this registry', '状态说明的是本站验证到了什么，不代表对插件代码作出安全背书。': 'Statuses describe what this registry verified; they are not a security endorsement of plugin code.',
    'Manifest 格式检查通过': 'Manifest format checked', '来源：社区目录': 'Source: community catalog', '从社区维护的公开目录同步；本站没有检查其 Manifest、功能质量或安全性。': 'Synchronized from a community-maintained public catalog; this registry did not check its Manifest, functionality, quality, or security.',
    '精选': 'Curated', '缺少有效 dsh.bundle': 'Valid dsh.bundle missing', '仓库已被发现并显示在浏览列表中，但不提供安装命令；补充有效声明后会自动转为可安装状态。': 'The repository is visible in the directory, but no install command is provided. It becomes installable automatically after adding a valid declaration.',
    '仓库已被发现，但不出现在默认插件列表中，也不提供安装命令；补充有效声明后会自动转为可安装状态。': 'The repository has been discovered, but it is not in the default plugin list and has no install command. It becomes installable automatically after adding a valid declaration.',
    '已隔离': 'Quarantined', '因误收录、重复、风险或治理决定被排除，不出现在公开列表。': 'Excluded for misclassification, duplication, risk, or a governance decision; not shown in the public list.',
    '验证边界': 'Verification boundary', '本站只检查公开元数据和 manifest 结构，不运行插件代码，不验证安装后的行为，也不持续监控权限变化。': 'The Registry checks public metadata and manifest shape only. It does not run plugin code, verify post-install behavior, or continuously monitor permission changes.',
    '复制安装命令只代表命令已进入剪贴板，不代表插件已经安装。安装前请自行检查仓库内容、依赖和所需权限。': 'Copying an install command only places it on the clipboard; it does not install the plugin. Review the repository, dependencies, and requested permissions before installation.',
    '同步与移除': 'Sync and removal', '公开数据每天自动同步数次，两次之间通常隔几个小时，偶尔更久。新仓库不会立即出现，元数据也可能在下一轮同步前保持旧值。': 'Public data syncs several times a day, usually a few hours apart and occasionally longer. New repositories do not appear immediately, and metadata may remain stale until the next sync.',
    '不再满足条件、已归档或被隔离的插件会从公开列表移除。为避免异常同步覆盖健康数据，数量大幅下降或发现不完整时会停止发布新快照。': 'Plugins that no longer qualify, are archived, or are quarantined are removed from the public list. A new snapshot is withheld when discovery is incomplete or counts drop unexpectedly.',
    '仓库需声明': 'The repository must declare the', 'Topic，供定时任务发现。': 'topic so the scheduled sync can find it.', 'package.json 的': 'In package.json,',
    'patch 路径不能是绝对路径，也不能通过': 'The patch path cannot be absolute or use', '跳出仓库目录。对应文件需要随仓库一同维护。': 'to leave the repository. Keep the referenced file in the repository.',
    '从 GitHub 安装会拉取源码，不是构建产物。TypeScript 包需要自包含的': 'Installing from GitHub fetches source code, not build output. A TypeScript package needs a self-contained',
    '脚本；用户可能还要在 profile 的': 'script. In the profile’s', '里允许': ', users may also have to enable', '。更稳妥的方式是发布到 npm，或让用户安装': '. Publishing to npm is more reliable, or have users install',
    '官方打包说明：': 'Official packaging guide: ', '本站收录规则': 'Registry listing rules', '正在连接站内审核通道…': 'Connecting to the on-site review channel…',
    '在 GitHub 报告 ↗': 'Report it on GitHub ↗', '用 GitHub 提交 ↗': 'Submit it on GitHub ↗',
    '匿名使用统计': 'Anonymous usage statistics',
    '你查看插件详情、复制安装命令、跳转 GitHub，或在首页搜索、切换分类时，本站会记录匿名事件，用来判断搜索好不好用、哪些插件有人看和复制。目前插件排序不使用这些数据。': 'When you view a plugin, copy an install command, open GitHub, or search or pick a category on the homepage, this site records an anonymous event. We use these events to judge how well search works and which plugins people view and copy. Plugin ranking does not use this data.',
    '搜索只记录结果数量、关键词的长度和文字类型（中文或英文），以及当时的分类，不记录你输入的内容。只有关键词正好是首页「试试」里的推荐词时，才会记下是哪一个。': 'For a search we record only the number of results, the length and script of the query (Chinese or Latin), and the active category. We do not record what you typed. The one exception is a query that exactly matches a “Try” suggestion on the homepage: then we record which suggestion it was.',
    '插件事件会记录插件 ID、发生在首页还是详情页，以及你是从搜索、分类、列表还是站外来到这里，不记录具体的来源网址。': 'A plugin event records the plugin ID, whether it happened on the homepage or a plugin page, and whether you came from search, a category, the list, or another site. The exact address you came from is not recorded.',
    '本站不使用 Cookie，不保存 IP。去重用的是加盐哈希后的访问者摘要，每天更换，不会把你不同日期的访问连在一起。数据保留三个月。': 'This site uses no cookies and stores no IP addresses. Visits are deduplicated with a salted hash that changes every day, so your visits on different days are not linked. Data is kept for three months.',
    '统计只反映站内行为：插件实际安装发生在你的终端，本站无法感知，也不会声称任何"下载量"。': 'The statistics cover only what happens on this site. Installation happens in your terminal, where this site cannot see it, so we never claim any download count.',
    '检查我的仓库': 'Check my repository', '返回插件列表': 'Back to plugins',
    '匿名使用统计': 'Anonymous usage statistics', '本站收录规则': 'Registry listing rules',
    '本站在你查看插件详情、复制安装命令或跳转 GitHub 仓库时，记录一条匿名事件（插件 ID + 事件类型），用于改进推荐排序。不使用 Cookie，不存储 IP 明文，只保存加盐哈希后的访问者摘要用于去重计数。': 'When you view a plugin, copy its install command, or open its GitHub repository, this site records one anonymous event (plugin ID and event type) to improve recommendations. It uses no cookies and does not store your IP address, only a salted hash of the visitor used to avoid double counting.',
    '统计只反映站内行为：插件实际安装发生在你的终端，本站无法感知，也不会声称任何"下载量"。': 'The statistics cover activity on this site only. Installation happens in your terminal, where this site cannot see it, so no "download count" is ever claimed.',
    '本站掌握的信息': 'What this registry knows', '常见需求': 'Common needs', '页面目录': 'On this page'
  };

  /* Texts with numbers. $1 and $2 stand for the captured values. */
  var patterns = [
    [/^([\d,]+) 个结果$/, '$1 results'],
    [/^默认列表：共 ([\d,]+) 个可安装条目，隐藏 ([\d,]+) 个低信号条目$/, 'Default list: $1 installable entries, $2 low-signal entries hidden'],
    [/^数据更新于 (\d+) 小时前$/, 'Data updated $1h ago'],
    [/^数据更新于 (\d+) 天前$/, 'Data updated $1d ago'],
    [/^快照生成时间：(.+)$/, 'Snapshot generated at $1'],
    [/^更新于 (\d{4}-\d{2}-\d{2})$/, 'Updated $1']
  ];

  /** The English version of one complete text, or null when there is none. */
  function toEnglish(raw) {
    var text = String(raw).trim();
    if (Object.hasOwn(en, text)) return en[text];
    var numbered = text.match(/^(\d{2}) (.+)$/);
    if (numbered && Object.hasOwn(en, numbered[2])) return numbered[1] + ' ' + en[numbered[2]];
    var pattern = patterns.find(function (entry) { return entry[0].test(text); });
    return pattern ? text.replace(pattern[0], pattern[1]) : null;
  }

  if (typeof document === 'undefined') return { toEnglish: toEnglish };

  var STORAGE_KEY = 'harness-registry-locale';
  var storageAvailable = true;
  var saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    // Privacy settings and sandboxed contexts can deny access to storage.
    // Locale persistence is optional; the registry must still initialize.
    storageAvailable = false;
  }

  /* A link with ?lang=en or ?lang=zh decides the language for this tab only, so
     following it never overwrites the preference saved with the switch. */
  function linkedLocale() {
    var requested = (new URLSearchParams(location.search).get('lang') || '').toLowerCase();
    var linked = /^en(-|$)/.test(requested) ? 'en-US' : (/^zh(-|$)/.test(requested) ? 'zh-CN' : null);
    try {
      if (linked) sessionStorage.setItem(STORAGE_KEY, linked);
      return linked || sessionStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return linked;
    }
  }

  var browserLocale = navigator.language && navigator.language.toLowerCase().indexOf('zh') === 0 ? 'zh-CN' : 'en-US';
  var locale = [linkedLocale(), saved].find(function (value) { return value === 'en-US' || value === 'zh-CN'; }) || browserLocale;

  function translateNode(node) {
    var parent = node.parentElement;
    var text = node.nodeValue.trim();
    if (!text || !parent || /^(SCRIPT|STYLE|CODE)$/.test(parent.tagName)) return;
    var english = parent.getAttribute('data-en');
    // Page scripts may put another text here later; the attribute describes only this one.
    if (english) parent.removeAttribute('data-en');
    // [data-dyn] holds text written by plugin authors. Only the registry's own labels in it are translated.
    else if (parent.closest('[data-dyn]') && !parent.closest('.pill, .prow-updated')) return;
    else english = toEnglish(text);
    if (english) node.nodeValue = node.nodeValue.replace(text, function () { return english; });
  }

  function translateElement(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(translateNode);
    [root].concat(Array.from(root.querySelectorAll('[placeholder],[title],[aria-label],[data-intent-en]'))).forEach(function (el) {
      ['placeholder', 'title', 'aria-label'].forEach(function (attribute) {
        var english = el.hasAttribute(attribute) && toEnglish(el.getAttribute(attribute));
        if (english) el.setAttribute(attribute, english);
      });
      if (el.dataset.intentEn) el.dataset.intent = el.dataset.intentEn;
    });
  }

  function addSwitcher() {
    var host = document.querySelector('.topbar-r');
    if (!host || host.querySelector('.locale-switch')) return;
    var next = locale === 'zh-CN' ? 'en-US' : 'zh-CN';
    var button = document.createElement('button');
    button.className = 'locale-switch';
    button.type = 'button';
    button.lang = next;
    button.textContent = locale === 'zh-CN' ? 'EN' : '中';
    button.setAttribute('aria-label', locale === 'zh-CN' ? 'Switch to English' : '切换到中文');
    function disableSwitcher() {
      button.disabled = true;
      var message = locale === 'en-US' ? 'Language preference storage unavailable' : '无法保存语言偏好';
      button.lang = locale;
      button.title = message;
      button.setAttribute('aria-label', message);
    }
    if (!storageAvailable) disableSwitcher();
    button.addEventListener('click', function () {
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch (error) {
        disableSwitcher();
        return;
      }
      // Put the choice in the address as well, so that copying it shares this language.
      var url = new URL(location.href);
      url.searchParams.set('lang', next === 'en-US' ? 'en' : 'zh');
      location.replace(url);
    });
    host.insertBefore(button, host.lastElementChild);
  }

  document.documentElement.lang = locale;
  if (locale === 'en-US') {
    document.title = toEnglish(document.title) || document.title;
    translateElement(document.body);
    new MutationObserver(function (records) {
      records.forEach(function (record) {
        record.addedNodes.forEach(function (node) {
          if (node.nodeType === Node.TEXT_NODE) translateNode(node);
          else if (node.nodeType === Node.ELEMENT_NODE) translateElement(node);
        });
      });
    }).observe(document.body, { childList: true, subtree: true });
  }
  addSwitcher();

  return window.HRI18N = { locale: locale, toEnglish: toEnglish };
})();
