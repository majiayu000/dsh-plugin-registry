# 站内插件审核提交

发布页通过 Cloudflare Pages Function 把站内表单转换为 GitHub Issue。访问者留在站内完成仓库预检、作者确认和提交；服务端重新检查公开仓库信息，创建带 `plugin-submission` 标签的 Issue，并指派维护者。

## 流程

1. 浏览器检查公开仓库、`dsh-plugin` Topic、根目录 `package.json` 和仓库状态，并从 `data/plugin-shards/` 里的一个静态小文件查询是否已经收录。
2. 作者填写 GitHub 用户名、插件简介和可选说明。
3. Cloudflare Turnstile 生成人机验证令牌。
4. `POST /api/submissions` 在服务端再次验证输入、Turnstile 和 GitHub 仓库。
5. Function 在 `majiayu000/dsh-plugin-registry` 创建并指派公开审核 Issue。
6. 页面显示 Issue 编号和可追踪链接；重复提交返回现有审核记录。

GitHub Issue 是审核记录，不影响自动发现：符合条件的仓库不提交也会收录。同步任务排的是每两小时一次，但 GitHub 会跳过不少定时运行，实际每天数次，间隔通常在 6 小时左右。

已经收录的仓库不显示提交表单，只给出详情页链接。检查结果先写在页面上，之后的步骤失败也不会清掉；站内提交失败时，页面上的 GitHub 链接会带上预检结果和简介。Issue 里的 GitHub 用户名由提交人自己填写，没有核实，所以写成代码样式，不会通知任何人。

## Cloudflare 配置

在 Pages 项目 `dsh-plugin-registry` 的 **Settings → Variables and Secrets** 中配置：

- `GITHUB_SUBMISSIONS_TOKEN`：加密 Secret。使用仅授权本仓库、仅有 `Issues: Read and write` 权限的 fine-grained token。
- `TURNSTILE_SECRET_KEY`：加密 Secret。
- `TURNSTILE_SITE_KEY`：Turnstile 公共 site key。
- `GITHUB_REGISTRY_REPOSITORY`：可选，默认 `majiayu000/dsh-plugin-registry`。
- `GITHUB_REVIEWER`：可选，默认 `majiayu000`。
- `TRACK_SALT`：加密 Secret。给 `/api/track` 的访问者摘要加盐。未配置时埋点直接跳过，不会回退到公共盐。事件和查询见 [analytics.md](analytics.md)。

Turnstile Widget 需要允许 `plugin.dshdesk.com`。生产环境不要使用测试密钥。

本地联调时复制 `.env.example` 为 `.dev.vars` 并填写测试凭据，然后运行：

```sh
npm run dev:cloudflare
```

普通的 `npm run dev` 只启动 Vite 静态前端，因此检查完未收录的仓库后，站内通道会显示“站内提交暂时不可用”，GitHub 备用提交仍然可用。

## 安全边界

- GitHub Token 和 Turnstile Secret 只存在于 Cloudflare 服务端绑定中。
- POST 只接受同源 JSON 请求，并限制请求和字段长度。
- Turnstile 必须经过服务端 Siteverify，且校验 action 和 hostname。
- 服务端不信任浏览器预检，会独立读取仓库和 Manifest。
- Issue 内容是公开信息，表单不会收集邮箱或其他私密联系方式。

## 自动预检与收录 PR

`.github/workflows/submission-intake.yml` 在提交 Issue 打开、编辑、重开或打上 `plugin-submission` 标签时运行。带这个标签、或标题以 `[Plugin submission]` 开头的 Issue 都算提交，因为模板提交的 Issue 曾经没有带上标签。维护者也可以在 Actions 里手动运行，填 Issue 编号，用来处理工作流上线前的提交。

如果 **Settings → Actions → General** 里没有打开 “Allow GitHub Actions to create and approve pull requests”，工作流开不了 PR。这时预检结果照常发到 Issue 下，并附上收录分支的对比链接，由维护者打开链接手动创建 PR。打开这个选项也会允许 Actions 批准 PR，是否打开由站长决定。

推送分支或开 PR 的命令出错时（例如 GitHub 临时故障），检查结果仍会发到 Issue 下，并写明收录 PR 没有准备好、附上运行日志；这次运行本身标记为失败。重新运行工作流，或手动处理。

1. `scripts/intake-from-issue.mjs` 读取站内表单（`## 插件仓库`）或 GitHub 模板（`### Plugin repository`）里的仓库地址和简介。
2. 在默认分支的当前提交上，用 `check:plugin` 的同一套代码检查 `package.json` 和每个 Patch 文件，同时检查仓库公开、未归档、不是 Fork，并记录许可证和 `dsh-plugin` Topic。提交号可以是 40 位（SHA-1）或 64 位（SHA-256）；安装命令只能固定到 40 位的提交，所以 SHA-256 仓库的安装命令不带提交号。根目录只声明了 `dsh.bundles`，或 GitHub 没有给出默认分支的最新提交时，写“没有检查”，不写“没通过”。
3. 在 Issue 下发一条检查结果留言。之后每次重查都更新这同一条留言，不会叠加。
4. 检查通过且仓库还不在 `sources/curated.json` 和 `sources/blocklist.json` 里时，在 `sources/curated.json` 末尾追加一条，在 `sources/overrides.json` 里按小写 `owner/repo` 标记 `origin: "issue"`，推到 `intake/issue-<编号>` 分支并开草稿 PR。PR 合并后关闭 Issue。仓库如果已经被自动收录，留言里会附上详情页链接。
5. 如果收录分支上已经有维护者的提交，之后的重查只更新留言，不再覆盖这个分支。

收录 PR 是草稿，合并前要做的事：

- 改写 `description.zh` 和 `description.en`。两者都先填了提交人的简介，要补上联网、子进程和文件访问的说明，写法参照 `docs/submissions-*.md`。
- 确认分类。快照里的分类和按简介推断的分类不一致时，PR 说明会把两个都列出来。
- `install` 用 `github:owner/repo`，同步时固定到它验证过的提交。要改成固定 npm 版本或 Release 包时，在合并前修改。
- 用 `GITHUB_TOKEN` 开的 PR 不会自动触发 `Pull request checks`。改写简介后推上去的提交会触发它，也可以在 Actions 里对这个分支手动运行。

Issue 内容一律当作不可信数据：只在脚本里解析，不进入 shell 命令。写回 GitHub 的文字不能 @ 到别人：`@` 后面加零宽空格，`&#64;` 这类实体转义（GitHub 会先解码实体再识别提及），Release 标签和分支名放进代码样式并去掉反引号。提交仓库里的任何代码都不会执行。格式检查不等于安全背书。
