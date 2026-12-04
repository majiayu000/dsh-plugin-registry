# 2026-12-05 社区插件收录

接受 PerryLink 提交的 12 个插件（[#142](https://github.com/majiayu000/dsh-plugin-registry/issues/142)–[#153](https://github.com/majiayu000/dsh-plugin-registry/issues/153)）。它们此前已通过自动发现以 `manifest_verified` 收录，这次通过 `sources/curated.json` 转为精选来源，`sources/overrides.json` 记录 Issue 来源。格式检查不等同于安全背书。

## 固定发布物

12 个都固定到 npm 版本。npm 包的 integrity（sha512）与下载的 tarball 重新计算的结果一致；`gitHead` 指向 GitHub 上存在的提交。包内除 `lib/`（由 `src/` 编译出的 TypeScript 产物，不入 git）以外的文件与 `gitHead` 源码逐字节一致。`lib/` 没有重新构建比对。

| 申请 | npm 包 | 源码提交（gitHead） | 对应 GitHub Release |
| --- | --- | --- | --- |
| #142 | `dsh-industry-research@0.3.29` | `442119dfd133` | v0.3.29 |
| #143 | `dsh-research-report@0.4.6` | `c8a3aec972df` | 无（最新 Release 为 v0.4.5） |
| #144 | `dsh-fund-research@0.5.7` | `dc38e0f4c48e` | v0.5.7 |
| #145 | `dsh-data-quality@0.3.30` | `ccd7ab5e6cde` | v0.3.30 |
| #146 | `dsh-session-sync@0.3.7` | `316aa5ba05b3` | 无（最新 Release 为 v0.3.6） |
| #147 | `dsh-claude-move@0.4.23` | `144ef064a9a5` | 无（最新 Release 为 v0.4.22） |
| #148 | `dsh-library@0.3.4` | `e296d8f66704` | v0.3.4 |
| #149 | `dsh-defend@0.3.31` | `ec549b432d8c` | 无（最新 Release 为 v0.3.30） |
| #150 | `dsh-local-ai@0.2.33` | `bd6dd9c3f3f2` | v0.2.33 |
| #151 | `dsh-click@0.3.34` | `2d36434c4f42` | v0.3.34 |
| #152 | `dsh-talk@0.3.32` | `c79575865eb0` | v0.3.32 |
| #153 | `dsh-observe@0.2.31` | `17a31f2131ff` | v0.2.31 |

## 本次验证

- 12 个仓库都公开、Apache-2.0，带 `dsh-plugin` Topic。
- 在解压后的 npm 包上运行本仓库的 `check:plugin`，12 个都通过 manifest 和 Patch 检查。
- 在 `gitHead` 源码中检索外部网络地址、子进程和文件写入，结论写进各条简介。没有发现 `eval` 或 `new Function`。
- 这次没有在隔离的 DSH Profile 里做安装 smoke，`verification.installation` 保持 `not_tested`。

## 各项边界

- **dsh-click**：通过 `powershell.exe` 控制本机桌面，OCR 调用本机 `tesseract`，可以操作任何窗口。
- **dsh-observe**：总开关默认关闭。开启后，LLM 提示词、回复和推理内容的采集默认都打开（脱敏后），发送到用户配置的 OTLP 端点或 Langfuse（默认 Langfuse Cloud）。
- **dsh-session-sync**：会话以明文推送到用户配置的 git 远端。
- **dsh-library**：可选的 OpenAI 兼容 embedding 接口会收到文档片段。
- **dsh-talk**：选择 edge-tts 或 FunASR 服务时，文本或语音会发送到对应服务；whisper.cpp 和 piper 在本机运行。
- **dsh-fund-research**：调用 eastmoney.com 的公开接口；**dsh-research-report** 解析 DOI；**dsh-industry-research** 只通过宿主的 `ctx.web` 联网。
- **dsh-claude-move**：读取本机 `~/.claude`、`~/.codex`、`~/.hermes` 等目录，只复制。
- **dsh-defend**、**dsh-data-quality**、**dsh-local-ai**（只连本机 Ollama）不访问外部网络。
