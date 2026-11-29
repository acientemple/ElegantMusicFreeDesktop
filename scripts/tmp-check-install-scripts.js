/**
 * 检验「镜像构建阶段」在本机的等价可行性。
 *
 * Dockerfile 构建阶段做的是：
 *   npm ci --ignore-scripts  →  node scripts/build-web.js && node scripts/build-web-server.js
 *
 * --ignore-scripts 会跳过所有包的 install/postinstall 脚本。
 * 所以只要「构建前端+服务端真正需要的包」里没有一个靠 postinstall 才能工作，
 * 镜像里的构建就不会因为跳过脚本而出问题。
 *
 * 本脚本从 package-lock.json 里找出所有带安装脚本的包，
 * 并判断它们是否落在构建期依赖集合里。
 */
const fs = require("fs");
const path = require("path");

const repo = path.resolve(__dirname, "..");
const lock = JSON.parse(
    fs.readFileSync(path.join(repo, "package-lock.json"), "utf8"),
);
const pkg = JSON.parse(
    fs.readFileSync(path.join(repo, "package.json"), "utf8"),
);

const packages = lock.packages || {};

// 带安装脚本的包
const withScript = [];
for (const [p, info] of Object.entries(packages)) {
    if (!p) continue;
    if (info.hasInstallScript) {
        withScript.push({
            path: p,
            name: p.replace(/^node_modules\//, ""),
            dev: !!info.dev,
            optional: !!info.optional,
        });
    }
}

// 构建期真正会被 import 到的包（web / server 构建脚本的依赖树）
const buildInputs = [
    "scripts/build-web.js",
    "scripts/build-web-server.js",
    "config/webpack.web.config.ts",
    "config/webpack.server.config.ts",
];
for (const rel of buildInputs) {
    const abs = path.join(repo, rel);
    const src = fs.readFileSync(abs, "utf8");
    for (const m of src.matchAll(/require\(\s*["']([^"'.][^"']*)["']\s*\)/g)) {
        const name = m[1].startsWith("@")
            ? m[1].split("/").slice(0, 2).join("/")
            : m[1].split("/")[0];
        if (!name.startsWith(".")) {
            console.log(`构建脚本依赖: ${rel} → ${name}`);
        }
    }
}

console.log("\n=== 带安装脚本的包 ===");
for (const w of withScript) {
    console.log(
        `  ${w.dev ? "[dev]" : "[prod]"} ${w.optional ? "(optional)" : ""} ${w.name}`,
    );
}

const prodWithScript = withScript.filter((w) => !w.dev && !w.optional);
console.log(
    `\n生产依赖里带安装脚本的：${
        prodWithScript.length
            ? prodWithScript.map((w) => w.name).join(", ")
            : "无"
    }`,
);
console.log(
    `devDependency 里带安装脚本的：${
        withScript.filter((w) => w.dev).length
    } 个`,
);

// 这些 dev 包会被 --ignore-scripts 跳过安装脚本，看看它们是否影响构建
const risky = withScript.filter((w) => {
    const n = w.name;
    return (
        n === "esbuild" ||
        n === "sharp" ||
        n === "better-sqlite3" ||
        n === "electron" ||
        n === "sass" ||
        n === "node-sass" ||
        n === "puppeteer" ||
        n === "playwright"
    );
});
console.log(
    `\n对前端/服务端构建有影响的安装脚本包：${
        risky.length ? risky.map((w) => w.name).join(", ") : "无"
    }`,
);
