# Registry 数据治理

Registry 的公开列表只包含两种可信等级：

- `curated`：来自仓库内精选目录 [`sources/curated.json`](../sources/curated.json)，并在能够检查时满足与自动发现相同的可安装契约。精选目录可用 `npm run export:curated` 从快照再生。
- `manifest_verified`：由 GitHub Topic 或社区目录自动发现，`package.json` 声明了有效的 `dsh.bundle`。`patch` 可为单个安全相对路径或非空路径列表，每个引用的 Patch 文件都必须存在且是顶层 YAML 数组（允许空数组，与 DSH loader 一致）。任一文件缺失、无效或未能验证，都不能据此获得新的验证通过状态。

社区目录不可用或校验失败时，Actions 会显示告警。已有完整快照的同步会从上一份快照和审核记录取仓库身份，重新走 GitHub 公开性、manifest 和治理检查，Topic 与精选数据继续更新。缺少完整快照时整轮停止并保留已有文件。

元数据批量查询保留成功解析的仓库。GitHub 没有确认公开的仓库从安装列表、待确认和隔离记录中排除。同步日志汇报被隐去的精选条目数。原始 `sources/curated.json` 记录保留，后续同步可重新确认。部分响应仍受下述 GraphQL 比例门禁和快照健康门禁约束。

GitHub 确认改名后的仓库为同一公开仓库，且精选与自动发现都是 Web Git 安装、验证到了同一提交时，同步保留精选条目。npm 安装或独立的 bundle 子目录继续按各自的契约处理。

另外两种状态保存在 `public/data/registry-audit.json`，不会进入可安装插件列表：

- `pending_review`：候选仓库存在，但尚未通过 manifest 契约；仓库名称、简介或额外 Topic 还需提供至少一个 DSH 关联信号，网页才会在「缺少有效 dsh.bundle」筛选中展示仓库并链接 GitHub，且不会提供安装命令。默认浏览列表只包含可安装插件。
- `quarantined`：被维护者明确隔离，或仅命中发现 Topic、没有其他 DSH 关联信号。

仅有用于发现的 `dsh-plugin` Topic、没有有效 bundle，也没有其他 DSH 关联信号的仓库会被排除。有效 `dsh.bundle` 不受这条候选相关性规则影响。

## 默认列表与低信号条目

可安装列表中的所有条目都保留在快照、详情页和公开 API 中。网站默认浏览列表与首页统计只计「默认列表」，隐藏下列低信号条目；筛选「全部条目（含低信号）」或「仅低信号条目」可随时查看，首页统计下方写明总数与隐藏数。判定在浏览端和构建端由 [`assets/listing-quality.js`](../assets/listing-quality.js) 用快照已有字段计算，不改变快照结构，也不增加部署文件体积。

- `bulk_publisher`：同一 owner（不区分大小写）在可安装列表中有至少 `bulkPublisherMinListings` 个条目，且该条目自身 Stars、Forks 均为 0、没有 Release。获得任一信号即回到默认列表。
- `duplicate`：与另一仓库的条目 `verifiedCommit` 相同（同一仓库改名或镜像），或仓库名与非空简介都相同（副本）。组内保留豁免条目优先、Stars、Release、Forks 依次更高的一条，其余标记。`verifiedCommit` 是仓库 HEAD，同一仓库用 `dsh.bundles` 声明的多个插件天然共享它；与保留条目同仓库（`id` 中 `#` 之前的部分相同）的条目是不同的插件，不因提交相同而标记。

社区目录、issue 申请通过（`origin: issue`）和特别收录（`special` / `recommendationSource`）条目不参与自动降级。低信号不是隔离：不写入 `sources/blocklist.json`，也不影响安装命令。屏蔽整个账号仍需要具体的恶意、误收录或重复理由。

阈值只在 `LISTING_QUALITY_CONFIG` 中维护。`bulkPublisherMinListings = 50` 的依据（2026-11-12 快照，24,926 个可安装条目、15,346 个 owner）：owner 条目数 P99 = 8、P99.9 = 27，达到 50 的只有 7 个 owner，却占 1,918 个条目（7.7%）；取 P99.9 的约两倍，避免误伤 20–30 个条目的活跃作者。按此阈值共有 1,546 个低信号条目（批量 1,498、重复 48），默认列表为 23,380 个。调整阈值时需在 PR 中给出新快照的同类分布。

仓库体积或「无代码」暂不作为信号：快照没有仓库大小字段，补充需要额外 GitHub API 请求；`language` 为空的仅 124 条，且纯 YAML Patch 插件本身合法。

## 人工治理

人工收录记录：[2026-10-21 社区插件申请 #77–#81](submissions-2026-10-21.md)，包含固定发布物、安装 smoke 检查与兼容边界；[2026-11-23 #111、#124、#138](submissions-2026-11-23.md)。

- 在 `sources/blocklist.json` 中按 `owner/repo` 排除恶意仓库、误收录、教程或重复项目，并记录原因。
- 在 `sources/overrides.json` 中按小写 `owner/repo` 修正 `name`、`description`、`category`、`icon`、`install`、`special` 或展示用的 `recommendationSource` 标记。底层来源、可信等级和仓库身份不能被覆盖。
- `npm run backfill:categories` 仅回填分类。已发布条目优先使用小写完整 ID 对应的修正记录；若没有该记录，再查仓库级记录。选中的记录未指定分类时仍按规则推断。待审核条目不应用人工分类修正。自动发现条目的旧分类不算声明，没有命中规则时归入 `tools`。
- 作者明确要求停用的插件写入 `sources/blocklist.json`，精选源中的记录保留。只删除精选记录没有用，自动发现会再次收录它。

## 分类规则

自动发现的条目没有声明分类，由 `scripts/registry-core.mjs` 的 `inferCategory` 按关键词推断。「插件市场」只看仓库名和简介的前 60 个字符，并按整词匹配。`dsh-plugin-market` 这类 Topic 表示作者想在哪里上架，不说明插件的用途。简介靠后的位置提到市场，多半是在讲去哪里安装。

规则改动会在下一次同步时重新计算全部自动发现条目，精选条目已声明的分类不变。2026-12-31 的快照有 37,134 个自动发现条目，新规则改变其中 2,252 个的分类，「插件市场」从 1,747 个降到 255 个。

## 简介乱码

有些仓库的简介保存时，中文全部变成了问号。连续出现三个以上问号，并且问号不少于剩余的可读文字（不计 DSH、plugin 这类产品词）时，按没有简介处理。其他带问号的简介原样保留。

## npm 安装命令

同步会查询 npm 安装命令指向的包，结果写入 `plugin.npm`：

- `published`：命令会装到的版本存在，`version` 是该版本。
- `deprecated`：作者弃用了命令会装到的版本。
- `missing`：装不到。`missing` 字段说明原因：`package` 是包不存在，或全部版本已撤回；`version` 是包还在，但没有命令要装的版本。旧快照没有这个字段。

`dshRange` 是该版本声明支持的 DSH 版本：先看 `engines.dsh`，没有时看对 DSH 包的 `peerDependencies`，与 GitHub 插件规则相同。没有声明、不是有效的 SemVer 范围或超过 1000 个字符时不写。网页用它判断 npm 命令装到的版本是否支持当前 DSH；GitHub 命令仍按锁定提交里的 `package.json` 判断。

查询最多 8 个并发，总时长不超过 3 分钟。没有得到结果的包沿用上一次的记录。一次新增的 `missing` 超过 5 个且超过一成时，视为 npm 故障，也沿用上一次的状态。这项检查不会中止同步。Actions 日志会用告警列出 `missing` 和 `deprecated` 的条目，由维护者在 `sources/` 中改正命令。

快照顶层的 `harness` 记录 npm 上 `@deepseek-ai/dsh` 的 `latest` 版本和查询时间。查询失败时保留上一次的记录。

## 首次收录时间

`firstSeenAt` 是插件第一次出现在完整快照中的时间，只在前后两份快照都是完整发现时写入。开始记录之前已经收录的条目没有这个字段，也不补日期。

以下情况不算新插件，沿用原来的日期；原来没有日期的继续为空：

- 仓库改名、转移，或复制后没有新提交：提交和 bundle 目录相同。
- 改名后又有新提交：owner、包名和 bundle 目录相同，并且旧条目已经消失。
- 消失后 30 天内恢复。

`registry-audit.json` 的 `recentlyRemoved` 保存最近 30 天消失的条目，供下一次同步比对。其中一些仓库已经转为私有，所以只保存 ID、提交和包名的摘要。

### 2026-12-26 · [FinShield 智安盾 #202](https://github.com/majiayu000/dsh-plugin-registry/issues/202)

在 Windows 或 macOS 上，按[作者的安装步骤](https://github.com/finogeeks/finsafe/blob/8855bbb8b52aacace680c96437a6478e9acca02d/integrations/dsh/README-zh.md)打开 DSH Desktop「插件 → 添加插件」，输入 `@finogeeks2026/finshield-dsh`，启用后按提示重启，检查当前会话的防护状态。只输入包名可能获取更新版本。[Windows 首次启用](https://github.com/finogeeks/finsafe/blob/8855bbb8b52aacace680c96437a6478e9acca02d/integrations/dsh/windows/OPERATIONS-zh.md#L6-L20)可能联网下载原生组件并请求安装授权。移除插件后这些组件可能仍然保留。

目录另附固定 npm 版本的包管理命令。按 [DSH 0.3.0-rc.2 文档](https://github.com/deepseek-ai/deepseek-harness/blob/3c8592f5417a5cb74e52832ac656260f3a3b58ee/apps/desktop/README.md#bundled-command-runtime)，须先启动一次 Desktop，再完全退出，使用 Desktop 自带的 `dsh`。npm 安装的 `dsh` 无法操作 Desktop 的专用配置。包管理成功不能证明已经启用防护。该条目不进入仅收录 Web Git 目标的 Discover 索引。

审核时核对了 npm 0.12.7 和 0.12.10 发布包的 SHA-512 完整性，两版均通过清单和 Patch 检查。0.12.10 包内的 `package.json`、`cordis.patch.yml`、`LICENSE.rtf` 和 `README.md` 与 [integrations/dsh](https://github.com/finogeeks/finsafe/tree/8855bbb8b52aacace680c96437a6478e9acca02d/integrations/dsh) 逐字节一致，npm 未提供 `gitHead`。要求 Node.js `>=24.9.0`、DSH `>=0.2.1-rc.5 <0.3.0 || 0.3.0-rc.2`。未运行插件、测试安装或验证沙箱效果。

## 写入门禁

同步在写文件之前先执行注册表契约校验。若上一份快照是完整发现，未认证的局部发现不能覆盖它；完整同步的插件总数下降超过 20%，或精选源（`curatedSource`，含因契约失败降级的条目）下降超过 15%，也会停止写入。GitHub GraphQL 批量校验返回部分数据的比例超过 5% 时同样中止（可用 `DSH_MAX_PARTIAL_RATIO` 调整），避免静默发布不完整的验证结果。

只有确认需要重建基线时，才可临时设置 `DSH_SYNC_ALLOW_UNSAFE=1`；此时快照 `stats` 会记录 `healthGateOverridden: true` 留痕。阈值可用 `DSH_MIN_PUBLISHED_RATIO` 与 `DSH_MIN_CURATED_RATIO` 调整。

GitHub 的每小时额度用完时，同步等到额度重置再继续。一次同步用于这类等待的时间合计不超过 30 分钟，因为正常同步约需 70 分钟，作业上限是 110 分钟。重置时间更晚时立即停止，由下一次定时运行接着做，错误信息会写明重置时间。

快照文件每行一个插件，方便在 git diff 中看出变化。`plugins.json` 接近 GitHub 单文件 100 MiB 的上限时（达到八成），日志会告警。

每次部署后运行 `npm run check:deployment`。它先等线上换成刚部署的版本，最多两分钟，再读取首页及其脚本、一个静态插件页、一个由 Function 返回的插件页和 `plugin-index.json`。没有通过的项目最多再试两轮。检查失败会让作业失败，但不会重新部署；定时同步还会写入告警 Issue。线上仍是旧版本、Functions 没有运行（多半是额度用完）、或 Cloudflare 要求浏览器验证时，只告警。

定时同步失败时，工作流会自动开启（或追加评论到）标题为 `[registry-sync] Scheduled sync failed` 的 GitHub Issue，恢复成功后自动关闭；站点顶栏也会展示"数据更新于 X 小时前"，超过 24 小时转为警示色。作业结论为 `cancelled` 时同样告警：超过 `timeout-minutes` 的作业以 `cancelled` 而不是 `failure` 结束，此前这类运行不会开 Issue。

同步作业的超时上限是 110 分钟。依据：2026-11 中旬单轮耗时 49–58 分钟（一周前为 39–47 分钟），并随候选仓库数增长——根 manifest 每轮全量重验是有意设计；原先的 60 分钟上限已无余量。110 分钟低于两小时的 cron 间隔，卡住的作业仍会在下一档之前被收回。

```bash
npm run sync:plugins
npm run validate:registry
npm test
```
