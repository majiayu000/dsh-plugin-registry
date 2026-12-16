# 2026-12-16 社区插件更新

[#192](https://github.com/majiayu000/dsh-plugin-registry/issues/192) Answer Variants · 回答增强（`ByeByeC/dsh-answer-variants`）从 `0.1.0-rc.10` 更新到公开 npm 预览包 `@byebyec/dsh-answer-variants@0.1.0-rc.11`（对应仓库标签 `v0.1.0-rc.11` 与提交 `1a159c48a8a8198b27d5585c871cbb67d27689b5`，npm `gitHead` 一致，integrity `sha512-X+73n6iqjZi1ftaNXJjx1DyKdMfOcFGQOIy2iQQfejRuyyaQrcH0tcQ9M4JO1KEz6ocwTdzT6DX+NBwZw3d3iw==`）。

- npm 包内全部文件与该提交逐字节一致；`lib/`、`client.js`、`cordis.patch.yml` 相对 `v0.1.0-rc.10` 无改动，本次仅更新说明、演示素材和发布流程。
- 包名、MIT 许可、`engines`（Node.js `>=22.6`、DSH `0.2.2-rc.5 || 0.2.1-rc.5`）与本机数据目录 `~/.dsh/answer-variants` 均与 rc.10 收录时一致。
- 中英文介绍按 #192 提供的文案更新，并在开头标注展示名 “Answer Variants · 回答增强”。`name` 字段仍保持仓库名 `dsh-answer-variants`，因为它参与条目 ID 推导，改成展示名会改变条目 ID。
- 本次未在真实 DSH 实例运行插件，`verification.installation` 保持 `not_tested`。
