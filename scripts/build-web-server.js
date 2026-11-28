/**
 * 构建 Web 版服务端。
 *
 * 用法：node scripts/build-web-server.js
 * 产物：out/web-server/index.js
 *
 * 之所以自己写脚本而不是用 webpack-cli：仓库里没装 webpack-cli，
 * 而 electron-forge 自带的构建链只服务于桌面版。
 */
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({
    noEmit: false,
    module: "commonjs",
    target: "ES2021",
});

require("ts-node/register/transpile-only");

const webpack = require("webpack");
const { serverConfig } = require("../config/webpack.server.config.ts");

webpack(serverConfig, (err, stats) => {
    if (err) {
        console.error(err);
        process.exit(1);
    }
    const info = stats.toJson({ errors: true, warnings: true });
    if (stats.hasErrors()) {
        console.error("构建失败：");
        (info.errors || []).forEach((e) => console.error(e.message || e));
        process.exit(1);
    }
    if (stats.hasWarnings()) {
        console.warn("构建告警：");
        (info.warnings || []).slice(0, 20).forEach((w) => console.warn(w.message || w));
    }
    console.log("服务端构建完成：out/web-server/index.js");
    console.log(
        `产物大小：${(info.assets?.[0]?.size / 1024 / 1024 || 0).toFixed(2)} MB`,
    );
});
