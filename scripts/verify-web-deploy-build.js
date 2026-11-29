/**
 * 验证 Dockerfile **构建阶段**能跑通（本机没有 Docker 时的等价验证）。
 *
 * Dockerfile 构建阶段做的是：
 *   COPY package.json package-lock.json ./
 *   RUN npm ci --ignore-scripts --no-audit --no-fund
 *   COPY . .
 *   RUN node scripts/build-web.js && node scripts/build-web-server.js
 *
 * 这里在临时目录里逐字复刻这三步，然后断言两个产物都生成了。
 *
 * 为什么单独验构建阶段：
 * 运行阶段（目录布局、环境变量、生产依赖）由 verify-web-deploy-layout.js 负责，
 * 但构建阶段有个隐患 —— `npm ci --ignore-scripts` 会**跳过所有包的安装脚本**，
 * 如果前端构建真的依赖某个包的 postinstall（比如 node-sass 编译原生绑定），
 * 镜像里的构建就会挂，而本机（装过 node_modules）永远是好的。
 *
 * 用法：node scripts/verify-web-deploy-build.js
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const repo = path.resolve(__dirname, "..");
const sim = path.join(os.tmpdir(), "mf-web-build-sim");

/** 跟 .dockerignore 对齐：这些不进构建上下文 */
const EXCLUDE_DIRS = new Set([
    "node_modules",
    "out",
    "web-dist",
    "release",
    ".git",
    ".github",
    ".claude",
    ".superpowers",
    ".idea",
    ".vscode",
    "docs",
]);

function run(cmd, args, cwd) {
    const r = spawnSync(cmd, args, {
        cwd,
        stdio: "inherit",
        shell: process.platform === "win32",
    });
    return r.status === 0;
}

console.log(`[build] 模拟目录：${sim}`);
fs.rmSync(sim, { recursive: true, force: true });
fs.mkdirSync(sim, { recursive: true });

// ── 步骤 1：只拷依赖清单 ──
fs.copyFileSync(path.join(repo, "package.json"), path.join(sim, "package.json"));
fs.copyFileSync(
    path.join(repo, "package-lock.json"),
    path.join(sim, "package-lock.json"),
);

// ── 步骤 2：npm ci --ignore-scripts（跟 Dockerfile 逐字一致）──
console.log("[build] npm ci --ignore-scripts …");
const installed = run(
    "npm",
    ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
    sim,
);
if (!installed) {
    console.error("[build] 依赖安装失败（网络问题可加 --offline 重试）");
    process.exit(1);
}

// ── 步骤 3：COPY . . ──
console.log("[build] 拷贝源码 …");
fs.cpSync(repo, sim, {
    recursive: true,
    force: true,
    filter: (src) => {
        const rel = path.relative(repo, src);
        if (!rel) return true;
        const top = rel.split(path.sep)[0];
        return !EXCLUDE_DIRS.has(top);
    },
});

// ── 步骤 4：跑两个构建脚本 ──
console.log("[build] node scripts/build-web.js …");
if (!run("node", ["scripts/build-web.js"], sim)) {
    console.error("[build] 前端构建失败");
    process.exit(1);
}
console.log("[build] node scripts/build-web-server.js …");
if (!run("node", ["scripts/build-web-server.js"], sim)) {
    console.error("[build] 服务端构建失败");
    process.exit(1);
}

// ── 断言产物 ──
const artifacts = [
    ["web-dist/index.html", "前端入口"],
    ["web-dist/manifest.json", "PWA manifest"],
    ["web-dist/sw.js", "Service Worker"],
    ["out/web-server/index.js", "服务端 bundle"],
];
let failed = 0;
for (const [rel, desc] of artifacts) {
    const abs = path.join(sim, rel);
    const ok = fs.existsSync(abs) && fs.statSync(abs).size > 0;
    if (!ok) failed++;
    console.log(
        `[build] ${ok ? "PASS" : "FAIL"} ${desc} → ${rel}` +
            (ok ? ` (${(fs.statSync(abs).size / 1024).toFixed(0)}KB)` : " 缺失"),
    );
}

// PWA 图标是构建期生成的
const icon = path.join(sim, "web-dist", "icons", "icon-192.png");
const iconOk = fs.existsSync(icon);
if (!iconOk) failed++;
console.log(`[build] ${iconOk ? "PASS" : "FAIL"} PWA 图标 → web-dist/icons/icon-192.png`);

fs.rmSync(sim, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `\n[build] ${failed} 项失败` : "\n[build] 全部通过");
process.exit(failed ? 1 : 0);
