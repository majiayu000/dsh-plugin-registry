# 2026-12-14 社区插件收录

[#174](https://github.com/majiayu000/dsh-plugin-registry/issues/174) DeepSeek Harness Answer Variants（`ByeByeC/dsh-answer-variants`）使用公开 npm 预览包 `@byebyec/dsh-answer-variants@0.1.0-rc.10`（对应仓库提交 `cd066637d8492cec0dab358c03284ea9b3e9e517`，integrity `sha512-7JsK5upRLGH8dHVz/bnPt9T1IBin8WjHanr/UUvYcY8/AkWUW/UKCuPGcwUF9Km+WF9YM7ufWjpGh2R54DmIhA==`）。

- 仓库与 npm 包均采用 MIT 许可，无第三方运行时依赖，已移除早先 `rc.8` 的 `private: true` 标记。
- `npm run check:plugin -- ByeByeC/dsh-answer-variants` 通过 manifest（`./cordis.patch.yml`）与 patch（`@byebyec/dsh-answer-variants`）校验。
- 代码审计确认无隐蔽外联或子进程执行；仅在 `~/.dsh/answer-variants`（或 `ANSWER_VARIANTS_DATA_DIR`）本地持久化回答版本。
- 包声明要求 Node.js `>=22.6`、DSH `0.2.2-rc.5 || 0.2.1-rc.5`。本次未在真实 DSH 实例运行插件，`verification.installation` 保持 `not_tested`。
