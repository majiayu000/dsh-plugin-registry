# 2026-12-25 社区插件收录

[#210](https://github.com/majiayu000/dsh-plugin-registry/issues/210) 收录 [ToneRelay 的 Lightroom Classic 连接器](https://github.com/ReefRuan/tonerelay-portal/tree/8971ef8630c37a794fb181f370b77961ec06d64a/connectors/dsh)，包名 `tonerelay-lightroom-connector`，版本 `1.0.1-preview.1`，许可 `AGPL-3.0-only`。

- 投稿提交 `8971ef8` 和复核时的 [main 提交](https://github.com/ReefRuan/tonerelay-portal/tree/76eb5377b19b65b2644cb50b5e4562ce87955c50/connectors/dsh) 具有相同的子目录树 `39f8ace889d5c50acbb092290d6405c82862e1b1`。仓库公开、非 Fork、未归档，带有 `dsh-plugin` Topic。
- Issue 预检只读取网站根目录。根清单的 `dsh.bundles` 写作 `connectors/dsh`，缺少自动发现所需的 `./` 前缀。精选来源直接指向子目录，同步时将 GitHub 安装命令固定到实际检查的提交，保留 `path:/connectors/dsh`。
- 子包的 `package.json` 和 `cordis.patch.yml` 通过 `check:plugin`。要求 macOS 和 DSH `>=0.3.0-rc.2 <0.4.0`。补丁调用本机已有的 `$HOME/Library/Application Support/ToneRelay/bin/tonerelay-mcp`，不会安装 ToneRelay 或 Bridge。现有 Profile 已接入 ToneRelay 时应避免重复注册。
- 客户端可能发送照片预览和元数据给模型提供商。评分和旗标会修改已授权的 Lightroom 目录。本次没有安装或运行插件，`verification.installation` 保持 `not_tested`。
