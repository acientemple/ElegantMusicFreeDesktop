/**
 * 生成 Web 版的 PWA 资源：manifest / 图标 / Service Worker。
 *
 * 产物落在 `web-dist/`：
 * - `manifest.json` —— Web App Manifest
 * - `icons/icon-192.png`、`icons/apple-touch-icon.png`
 * - `sw.js` —— Service Worker
 *
 * 图标直接用仓库里的 `res/logo.png`（192×192）：
 * iPhone 主屏图标是 180×180，192 刚好够用；
 * 不想为了图标在构建链上引入原生图像库。
 */

const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const webDist = path.join(rootDir, "web-dist");
const iconSource = path.join(rootDir, "res", "logo.png");
const swSource = path.join(rootDir, "src", "web", "public", "sw.js");

/** 与网页版默认主题一致（src/web/styles.scss 里的 --primaryColor） */
const THEME_COLOR = "#f5a524";
const BACKGROUND_COLOR = "#16181d";

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function copyFile(from, to) {
    ensureDir(path.dirname(to));
    fs.copyFileSync(from, to);
}

/** Web App Manifest */
function writeManifest() {
    const manifest = {
        name: "BaiduDock（古楼亭）",
        short_name: "BaiduDock",
        description: "插件化的音乐播放器",
        lang: "zh-CN",
        dir: "ltr",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait-primary",
        background_color: BACKGROUND_COLOR,
        theme_color: THEME_COLOR,
        icons: [
            {
                src: "/icons/icon-192.png",
                sizes: "192x192",
                type: "image/png",
                purpose: "any",
            },
        ],
    };
    fs.writeFileSync(
        path.join(webDist, "manifest.json"),
        JSON.stringify(manifest, null, 2),
        "utf8",
    );
}

/**
 * 生成 PWA 资源。
 *
 * @returns {string} 产物说明
 */
function generatePwaAssets() {
    ensureDir(webDist);

    // 图标
    const iconDir = path.join(webDist, "icons");
    ensureDir(iconDir);
    copyFile(iconSource, path.join(iconDir, "icon-192.png"));
    // iOS 的 apple-touch-icon 不认 manifest，这张单独给
    copyFile(iconSource, path.join(iconDir, "apple-touch-icon.png"));

    // Service Worker
    copyFile(swSource, path.join(webDist, "sw.js"));

    // Manifest
    writeManifest();

    return "manifest.json + icons + sw.js";
}

module.exports = { generatePwaAssets, THEME_COLOR, BACKGROUND_COLOR };
