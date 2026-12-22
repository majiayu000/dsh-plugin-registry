# 2026-12-23 社区插件收录

[#193](https://github.com/majiayu000/dsh-plugin-registry/issues/193) Open Skydive（`IPADS-SAI/openskydive`）按提交人的要求固定到 `v0.1.6` 标签对应的提交 `e91e859e18a2d9a70f8b62eebeace7e47c9086e4`。它此前已由自动发现收录，但没有简介，安装来源是 `main` 分支。

- 仓库公开、MIT 许可，带 `dsh-plugin` Topic。`check:plugin` 对 `main` 和固定提交的 manifest 与 patch 检查都通过。
- 安装来源使用该提交的 GitHub 源码归档，因为 `github:` 写法会在同步时改为 `main` 的最新提交。原生「发现」索引只接受 `github:` 来源，所以这一条不再进入该索引，网站列表和详情页不受影响。
- 插件停用当前 Profile 的官方 macOS Computer Use 提供方，换成自带实现，并把「电脑操作模式」设为默认预设。
- 归档内有两个预编译的 arm64 程序：`dist/SkydivePanel` 和 `Skydive Computer Use.app`。作者说明为 ad-hoc 签名。本次没有从源码重新构建比对。
- 悬浮窗只接入本机回环地址上的 DSH 页面。在 JavaScript 产物中没有发现插件自己发起的外部网络请求；内置的新闻和游戏流程会在已授权的浏览器里打开 `cn.bing.com` 与 `play2048.co`。模型请求走用户的 DSH 配置。
- 需要用户授予辅助功能与录屏权限，仅支持 Apple 芯片、macOS 14 及以上、Node.js `>=24.9`、DSH `0.3.0-rc.2`。
- 本次未在真实 DSH 实例运行插件，`verification.installation` 保持 `not_tested`。格式检查不等同于安全背书。
