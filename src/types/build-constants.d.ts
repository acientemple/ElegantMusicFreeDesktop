/**
 * 构建期注入的常量。
 *
 * `__APP_VERSION__` 由 `config/webpack.server.config.ts` 的 DefinePlugin 注入，
 * 值取自 `package.json` 的 `version`。
 *
 * 为什么要注入而不是手写字符串：
 * 服务端对外报告的版本号（`/api/health`、`/api/global-context`）
 * 曾经一直写死成 `"0.0.8"`，跟应用实际版本（现在是 1.0.0-beta.x）对不上，
 * 排查线上问题时很容易被这个假版本号带偏。
 *
 * 环境变量 `MUSICFREE_APP_VERSION` 仍然优先于它（部署时可以覆盖）。
 */
declare const __APP_VERSION__: string;
