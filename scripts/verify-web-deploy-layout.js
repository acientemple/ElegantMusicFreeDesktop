/**
 * 验证网页版的**部署目录布局**。
 *
 * 本机没装 Docker 时，靠这个脚本按 Dockerfile 的结构搭一份，
 * 用 Dockerfile 里那套环境变量把服务端跑起来，逐个接口验一遍。
 *
 * 覆盖的是 Dockerfile 里最容易出错的部分：
 * - 目录结构与相对路径（服务端按 `__dirname/../../themepacks` 找内置主题包）
 * - 环境变量（路径指向哪、前端产物读不读得到）
 * - 种子逻辑（内置插件 / 内置主题有没有被拷进数据目录）
 * - 运行期依赖（bundle 在 out/web-server/，node_modules 必须在它上面一层）
 *
 * 用法：node scripts/verify-web-deploy-layout.js
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const repo = path.resolve(__dirname, "..");
const sim = path.join(os.tmpdir(), "mf-web-deploy-sim");
const dataDir = path.join(sim, "data");
const port = Number(process.env.VERIFY_PORT || 8896);

function copyDir(from, to) {
    fs.cpSync(from, to, { recursive: true });
}

fs.rmSync(sim, { recursive: true, force: true });
fs.mkdirSync(path.join(sim, "out", "web-server"), { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

// ── 按 Dockerfile 的结构搭 ──
copyDir(path.join(repo, "out", "web-server"), path.join(sim, "out", "web-server"));
copyDir(path.join(repo, "web-dist"), path.join(sim, "web-dist"));
copyDir(path.join(repo, "res"), path.join(sim, "res"));
copyDir(path.join(repo, "themepacks"), path.join(sim, "themepacks"));
// 内置插件：镜像里是 `COPY deploy/plugins ./plugins`
copyDir(path.join(repo, "deploy", "plugins"), path.join(sim, "plugins"));

// 运行期依赖：服务端 bundle 把第三方包留成外部引用，
// node_modules 必须能从 bundle 往上找得到（镜像里是 /app/node_modules）
fs.symlinkSync(
    path.join(repo, "node_modules"),
    path.join(sim, "node_modules"),
    "junction",
);

const bundledPlugins = fs
    .readdirSync(path.join(sim, "plugins"))
    .filter((it) => it.endsWith(".js"));

console.log(`[verify] 模拟目录：${sim}`);
console.log(`[verify] 内置插件 ${bundledPlugins.length} 个`);

const child = spawn(
    "node",
    [path.join(sim, "out", "web-server", "index.js")],
    {
        cwd: sim,
        env: {
            ...process.env,
            NODE_ENV: "production",
            HOST: "127.0.0.1",
            PORT: String(port),
            MUSICFREE_WEB_ROOT: path.join(sim, "web-dist"),
            MUSICFREE_RES_PATH: path.join(sim, "res"),
            MUSICFREE_DATA_DIR: dataDir,
            MUSICFREE_BUILTIN_PLUGINS: path.join(sim, "plugins"),
            MUSICFREE_PROXY_ALLOWLIST: "music.126.net,gtimg.cn",
        },
        stdio: ["ignore", "pipe", "pipe"],
    },
);

let output = "";
child.stdout.on("data", (c) => (output += c.toString()));
child.stderr.on("data", (c) => (output += c.toString()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(pathname, expectType) {
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`);
    const body = await res.text();
    const type = res.headers.get("content-type") ?? "";
    return {
        ok: res.status === 200 && type.includes(expectType),
        status: res.status,
        type,
        length: body.length,
    };
}

setTimeout(async () => {
    const cases = [
        ["/api/health", "application/json", "健康检查"],
        ["/", "text/html", "SPA 首页"],
        ["/manifest.json", "application/json", "PWA manifest"],
        ["/sw.js", "javascript", "Service Worker"],
        ["/icons/icon-192.png", "image/png", "PWA 图标"],
        ["/lang/zh-CN.json", "application/json", "语言包"],
        ["/api/theme/list", "application/json", "主题包列表"],
        ["/api/plugins", "application/json", "插件列表"],
    ];

    let failed = 0;
    for (const [pathname, type, desc] of cases) {
        try {
            const r = await probe(pathname, type);
            if (!r.ok) {
                failed++;
            }
            console.log(
                `[verify] ${r.ok ? "PASS" : "FAIL"} ${desc} ${pathname} → ${r.status} ${r.type} (${r.length}B)`,
            );
        } catch (e) {
            failed++;
            console.log(`[verify] FAIL ${desc} ${pathname} → ${e.message}`);
        }
    }

    // 内置插件播种
    const pluginDir = path.join(dataDir, "musicfree-plugins");
    const seeded = fs.existsSync(pluginDir) ? fs.readdirSync(pluginDir) : [];
    const pluginOk = seeded.length === bundledPlugins.length;
    if (!pluginOk) {
        failed++;
    }
    console.log(
        `[verify] ${pluginOk ? "PASS" : "FAIL"} 内置插件播种 → ${seeded.length}/${bundledPlugins.length}`,
    );

    // 内置主题播种（靠 __dirname/../../themepacks 解析）
    const themeDir = path.join(dataDir, "musicfree-themepacks");
    const themes = fs.existsSync(themeDir) ? fs.readdirSync(themeDir) : [];
    const themeOk = themes.length >= 3;
    if (!themeOk) {
        failed++;
    }
    console.log(
        `[verify] ${themeOk ? "PASS" : "FAIL"} 内置主题播种 → ${themes.join(", ")}`,
    );

    console.log("--- 服务端日志 ---");
    console.log(output.trim());

    try {
        child.kill();
    } catch {
        // 已经退出
    }
    // 等子进程真正退出，否则它还占着 node_modules 这个 junction，
    // 删目录会 EPERM
    await sleep(800);
    // junction 不能被 rmSync 递归删，先摘掉
    try {
        fs.unlinkSync(path.join(sim, "node_modules"));
    } catch {
        // 已经不在了
    }
    try {
        fs.rmSync(sim, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
        console.log(`[verify] 临时目录没删干净：${sim}`);
    }

    console.log(failed ? `\n[verify] ${failed} 项失败` : "\n[verify] 全部通过");
    process.exit(failed ? 1 : 0);
}, 6000);
