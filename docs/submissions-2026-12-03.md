# 2026-12-03 社区插件收录

[#159](https://github.com/majiayu000/dsh-plugin-registry/issues/159) dsh-archived-delete 使用 [v1.0.0 Release 包](https://github.com/5snbb/dsh-archived-delete/releases/tag/v1.0.0)。标签提交为 `e4f49f48f9a6880625e872aedf8f8b53ef75edfa`。包的 SHA-256 为 `3eda0f7dc350b0be1be55ae0b7f9fb37174ef703651b8a315fcb13ee07e21d5e`，与 GitHub 资产摘要一致。包内文件（含 MIT LICENSE）与标签源码逐字节一致。Release 包与标签源码均通过 `check:plugin` 的 manifest 和 Patch 检查。

- 服务端在宿主 `webServer` 上注册 `/api-ext/archived-delete/{delete,list,health}` 三个接口，只接受回环地址并校验同源。会话 ID 经正则校验，每次最多 100 条。
- 只删除 `workspaceRegistry` 归档集合中的会话；未归档会话返回 409，运行中的会话返回 `session-running`。删除内容为会话目录（目录名必须与会话 ID 一致）、`session_projcache` 投影缓存，以及归档、置顶和工作区记录。删除不可恢复。
- 代码中没有外部网络请求，浏览器端只调用上述本机接口。
- 包要求 DSH `>=0.2.2-rc.5 <0.3.0` 和 Node.js 22+。本次没有运行插件，`verification.installation` 保持 `not_tested`。
