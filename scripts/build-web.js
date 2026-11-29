/**
 * 构建 Web 版前端。
 *
 * 用法：node scripts/build-web.js
 * 产物：web-dist/index.html + web-dist/static/*.js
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
const { webConfig } = require("../config/webpack.web.config.ts");
const { generatePwaAssets } = require("./generate-pwa-assets");

webpack(webConfig, (err, stats) => {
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

    // PWA 资源（manifest / 图标 / Service Worker）
    const pwa = generatePwaAssets();

    const total = (info.assets || []).reduce((sum, it) => sum + (it.size || 0), 0);
    console.log("前端构建完成：web-dist/index.html");
    console.log(`PWA 资源：${pwa}`);
    console.log(`产物大小：${(total / 1024 / 1024).toFixed(2)} MB`);
});
