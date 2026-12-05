/**
 * 窗口隔离契约校验（真机 CDP）。
 *
 * 背景见 docs/superpowers/specs/2026-12-05-context-isolation-assessment.md：
 * 三窗口的 contextIsolation 靠 Electron 默认值生效，2026-12-05 起改为显式声明。
 * 这个脚本把「隔离真的生效」变成能反复跑的检查 —— 防止以后有人改 webPreferences
 * 或升级 Electron 后静默失守。
 *
 * 判据（CDP Runtime.evaluate 默认在 main world 执行）：
 *   - main world 取不到 Node 全局（require / process / module / Buffer / global）
 *   - contextBridge 暴露的 @shared/* 桥接键齐全
 *
 * 用法：
 *   npm run verify:isolation
 *   MUSICFREE_DEBUG_PORT / MUSICFREE_APP_PATH 可覆盖默认值
 *
 * 注意：宿主 Electron IDE 会注入 ELECTRON_RUN_AS_NODE=1，会让便携 exe 退化成
 * 纯 Node 静默退出；自启动分支显式剔除（见 PITFALLS.md B6 / B7）。
 */
/* eslint-disable @typescript-eslint/no-require-imports */

const { spawn, execSync } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const port = process.env.MUSICFREE_DEBUG_PORT || "9225";
const appPath = path.resolve(
    repoRoot,
    process.env.MUSICFREE_APP_PATH || "release/portable/MusicFree.exe",
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(p) {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${p}`, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => {
                try {
                    resolve(JSON.parse(body));
                } catch (e) {
                    reject(e);
                }
            });
        }).on("error", reject);
    });
}

async function connect(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(JSON.stringify(msg.error)));
            else resolve(msg.result);
        }
    });
    await new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve);
        ws.addEventListener("error", reject);
    });
    const evaluate = async (expression) => {
        const msgId = ++id;
        const result = await new Promise((resolve, reject) => {
            pending.set(msgId, { resolve, reject });
            ws.send(
                JSON.stringify({
                    id: msgId,
                    method: "Runtime.evaluate",
                    params: { expression, returnByValue: true, awaitPromise: true },
                }),
            );
        });
        if (result.exceptionDetails) {
            throw new Error(JSON.stringify(result.exceptionDetails));
        }
        return result.result.value;
    };
    return { ws, evaluate };
}

const PROBE = `(() => {
    const keys = Object.getOwnPropertyNames(window)
        .filter((k) => k.startsWith("@shared"));
    return {
        url: location.href.slice(0, 160),
        readyState: document.readyState,
        require: typeof window.require,
        process: typeof window.process,
        module: typeof window.module,
        Buffer: typeof window.Buffer,
        global: typeof window.global,
        hasPathBridge: typeof window.path,
        bridgeCount: keys.length,
        bridgeKeys: keys,
    };
})()`;

/** 关键桥接：少一个都说明 preload 没跑全 */
const REQUIRED_BRIDGES = [
    "@shared/i18n",
    "@shared/app-config",
    "@shared/message-bus/main",
    "@shared/service-manager",
    "@shared/plugin-manager",
    "@shared/short-cut",
];

async function main() {
    console.log("窗口隔离契约校验：");

    // 应用已在跑就直接接入；没跑就自己拉起来（结束时只清理自己启动的进程树）
    let child = null;
    let targets = [];
    try {
        targets = await getJson("/json/list");
    } catch {
        /* 未运行 */
    }
    // 只认真正的主窗口 target：上一个冒烟脚本 kill 进程树后，
    // /json/list 可能短暂残留 about:blank 之类的页，连上去会得到误导性结果。
    const hasMainWindow = (list) =>
        list.some((t) => t.type === "page" && t.url.includes("main_window"));
    if (!hasMainWindow(targets)) {
        console.log("  应用未运行，正在启动…");
        const env = { ...process.env, MUSICFREE_DEBUG_PORT: port };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(appPath, [], {
            cwd: path.dirname(appPath),
            env,
            stdio: "ignore",
        });
        for (let i = 0; i < 45; i++) {
            await sleep(1000);
            try {
                targets = await getJson("/json/list");
                if (hasMainWindow(targets)) break;
            } catch {
                /* 继续等 */
            }
        }
    } else {
        console.log("  应用已在运行，直接接入");
    }

    const page = targets.find(
        (t) => t.type === "page" && t.url.includes("main_window"),
    );
    if (!page) {
        throw new Error(`没找到主窗口（调试端口 ${port}）`);
    }

    const { ws, evaluate } = await connect(page);
    let data;
    try {
        for (let i = 0; i < 20; i++) {
            data = await evaluate(PROBE);
            if (data.readyState === "complete" && data.bridgeCount > 0) break;
            await sleep(1000);
        }
    } finally {
        ws.close();
        if (child && child.pid) {
            // Electron 多进程：只 kill 主进程会留孤儿持锁，见 PITFALLS.md B7
            if (process.platform === "win32") {
                try {
                    execSync(`taskkill /PID ${child.pid} /T /F`, {
                        stdio: "ignore",
                    });
                } catch {
                    /* 已退出 */
                }
            } else {
                child.kill();
            }
        }
    }

    const checks = [];
    const check = (name, ok, detail) => {
        checks.push({ name, ok, detail });
        console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
    };

    for (const key of ["require", "process", "module", "Buffer", "global"]) {
        check(
            `main world 无 Node 全局 ${key}`,
            data[key] === "undefined",
            `typeof=${data[key]}`,
        );
    }
    check("contextBridge 桥接已就绪", data.bridgeCount >= 10, `${data.bridgeCount} 个键`);
    for (const key of REQUIRED_BRIDGES) {
        check(`桥接键 ${key} 存在`, data.bridgeKeys.includes(key));
    }
    check("path 桥接可用", data.hasPathBridge === "object", `typeof=${data.hasPathBridge}`);

    console.log(`\n  主窗口：${data.url}`);
    const failed = checks.filter((c) => !c.ok);
    if (failed.length) {
        console.error(`\n✗ ${failed.length}/${checks.length} 项隔离契约未通过`);
        process.exit(1);
    }
    console.log(`\n✓ ${checks.length} 项隔离契约全部通过`);
}

main().catch((e) => {
    console.error(`\n✗ 隔离校验失败：${e.message}`);
    process.exit(1);
});
