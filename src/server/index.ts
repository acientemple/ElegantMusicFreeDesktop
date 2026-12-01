/**
 * Web 版服务端入口。
 *
 * 职责（阶段 1，够用即可）：
 * 1. **插件运行时**：复用桌面版那套插件管理代码，替代 Electron 主进程
 * 2. **音源代理**：解决 CORS 与带请求头的音源
 * 3. **静态托管**：前端 bundle + 语言包
 *
 * 数据（歌单、收藏、播放历史）仍在浏览器 IndexedDB 里，服务端无状态。
 */

import fs from "fs";
import fsp from "fs/promises";
import http from "http";
import os from "os";
import path from "path";
import { URL } from "url";

import AppConfig from "@shared/app-config/main";
import PluginManager from "@shared/plugin-manager/main";
import { dataDir, ipcRenderer } from "./stubs/electron.ts";
import { handleProxyRequest } from "./proxy.ts";
import {
    handleRelayRequest,
    hasOnlineClient,
    isEmptyResult,
    relayPluginCall,
} from "./relay.ts";
import { readBody, sendJson } from "./http-util";
import { LibraryStore } from "./library/store";
import { handleLibraryRequest } from "./library/routes";
import {
    getCurrentTheme,
    getThemeCss,
    getThemeIframe,
    installRemoteThemePack,
    listThemePacks,
    readThemeFile,
    seedBuiltinThemes,
    selectTheme,
    uninstallThemePack,
} from "./theme";

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";

/**
 * 把服务端自己的端口交给插件。
 *
 * 插件里的 `process.env` 是宿主给的 `env` 对象，读不到真正的环境变量，
 * 所以这里显式挂一个变量，由 plugin.ts 转发给插件（见 plugin.ts 的 env）。
 * 网页版服务端在海外，直连酷狗这类接口会被风控挡掉，
 * 但服务端自带的转发口能拿到结果，插件拿这个端口就能改走转发口。
 */
process.env.MUSICFREE_WEB_SERVER_PORT = String(port);

/** 前端构建产物目录 */
const webRoot = path.resolve(
    process.env.MUSICFREE_WEB_ROOT || path.resolve(__dirname, "../../web-dist"),
);

/** res 目录（语言包、图标等） */
const resDir = path.resolve(
    process.env.MUSICFREE_RES_PATH || path.resolve(__dirname, "../../res"),
);

const mimeTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".eot": "application/vnd.ms-fontobject",
    ".map": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
};

/** 阻止路径穿越：解析后必须仍在 root 之内 */
function resolveStatic(root: string, urlPath: string): string | null {
    let decoded: string;
    try {
        decoded = decodeURIComponent(urlPath);
    } catch {
        return null;
    }
    const target = path.resolve(root, "." + path.posix.normalize(decoded));
    const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
    if (target !== root && !target.startsWith(rootWithSep)) {
        return null;
    }
    return target;
}

async function serveStatic(
    res: http.ServerResponse,
    filePath: string,
    cacheable = false,
): Promise<boolean> {
    try {
        const stat = await fsp.stat(filePath);
        if (stat.isDirectory()) {
            return serveStatic(res, path.join(filePath, "index.html"), cacheable);
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
            "Content-Type": mimeTypes[ext] || "application/octet-stream",
            "Content-Length": stat.size,
            "Cache-Control": cacheable ? "public, max-age=31536000, immutable" : "no-cache",
        });
        fs.createReadStream(filePath).pipe(res);
        return true;
    } catch {
        return false;
    }
}

/*#region 插件运行时 -------------------------------*/

const fakeWindowManager = {
    mainWindow: null,
    getAllWindows: (): never[] => [],
} as any;

/** 歌单库：整个库一个文件，落在数据目录里 */
const libraryStore = new LibraryStore(
    path.join(dataDir, "library.json"),
);

/**
 * 首次启动时把插件复制过来。
 *
 * 两个来源，按顺序试：
 *
 * 1. `MUSICFREE_BUILTIN_PLUGINS` —— 部署包里自带的插件目录。
 *    Docker / PaaS 部署时插件得跟着镜像走，这是唯一的路径
 *    （桌面版的插件目录在 PaaS 机器上不存在）。
 * 2. 桌面版的插件目录 —— 本地开发时省得用户手动往服务端装插件。
 *
 * 插件目录里已经有 .js 就不动了（用户后来自己装的插件优先）。
 */
async function seedPlugins() {
    const pluginDir = path.join(dataDir, "musicfree-plugins");
    try {
        await fsp.mkdir(pluginDir, { recursive: true });
        const existing = await fsp.readdir(pluginDir);
        if (existing.some((it) => it.endsWith(".js"))) {
            return;
        }
    } catch {
        return;
    }

    // 1. 部署包里自带的插件
    const builtinDir = process.env.MUSICFREE_BUILTIN_PLUGINS;
    if (builtinDir) {
        try {
            const files = (await fsp.readdir(builtinDir)).filter((it) =>
                it.endsWith(".js"),
            );
            if (files.length) {
                for (const file of files) {
                    await fsp.copyFile(
                        path.join(builtinDir, file),
                        path.join(pluginDir, file),
                    );
                }
                console.log(
                    `[server] 已导入 ${files.length} 个内置插件：${builtinDir}`,
                );
                return;
            }
        } catch {
            // 目录不存在就继续找下一个来源
        }
    }

    // 2. 桌面版的插件目录
    const candidates = [
        process.env.MUSICFREE_DESKTOP_USERDATA,
        process.platform === "win32"
            ? path.join(process.env.APPDATA || "", "MusicFree")
            : path.join(os.homedir(), ".config", "MusicFree"),
        path.join(os.homedir(), ".config", "MusicFree"),
    ].filter(Boolean) as string[];

    for (const base of candidates) {
        const src = path.join(base, "musicfree-plugins");
        try {
            const files = await fsp.readdir(src);
            const jsFiles = files.filter((it) => it.endsWith(".js"));
            if (!jsFiles.length) {
                continue;
            }
            for (const file of jsFiles) {
                await fsp.copyFile(path.join(src, file), path.join(pluginDir, file));
            }
            console.log(`[server] 已从桌面版复制 ${jsFiles.length} 个插件：${src}`);
            return;
        } catch {
            // 试下一个候选路径
        }
    }
}

async function setupRuntime() {
    await AppConfig.setup(fakeWindowManager);
    await seedPlugins();
    await seedBuiltinThemes();
    await PluginManager.setup(fakeWindowManager);
    await PluginManager.loadAllPlugins();
    console.log(
        `[server] 插件加载完成：${PluginManager.plugins.length} 个 ->`,
        PluginManager.plugins.map((it) => it.name).join(", "),
    );
    // 歌单库
    await libraryStore.load();
    const libraryData = libraryStore.snapshot();
    console.log(
        `[server] 歌单库：${libraryData.sheets.length} 个歌单 / ${libraryData.musicStore.length} 首歌 ->`,
        libraryStore.filePath,
    );
}

/*#endregion*/

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    // 同源部署时前端与代理同源，这里放开 CORS 方便本地调试
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }

    try {
        /* 音源代理 */
        if (pathname === "/api/proxy") {
            handleProxyRequest(req, res);
            return;
        }

        /* 插件调用中继（桌面端注册 / 领任务 / 回传结果） */
        const relayHandled = await handleRelayRequest(
            {
                libraryEmpty: () => libraryStore.isEmpty(),
            },
            req,
            res,
            pathname,
            url.searchParams,
        );
        if (relayHandled) {
            return;
        }

        /* 歌单库 */
        const handled = await handleLibraryRequest(
            { store: libraryStore, relayOnline: hasOnlineClient },
            req,
            res,
            pathname,
            url.searchParams,
        );
        if (handled) {
            return;
        }

        /* 插件列表 */
        if (pathname === "/api/plugins" && req.method === "GET") {
            sendJson(res, PluginManager.delegates);
            return;
        }

        /* 插件管理 */
        if (pathname === "/api/plugin/uninstall" && req.method === "POST") {
            const { hash } = JSON.parse((await readBody(req)) || "{}");
            await PluginManager.uninstallPlugin(hash);
            sendJson(res, { ok: true, plugins: PluginManager.delegates });
            return;
        }
        if (pathname === "/api/plugin/install-remote" && req.method === "POST") {
            const { url } = JSON.parse((await readBody(req)) || "{}");
            await PluginManager.installPluginFromRemoteUrl(url);
            sendJson(res, { ok: true, plugins: PluginManager.delegates });
            return;
        }
        if (pathname === "/api/plugin/install-local" && req.method === "POST") {
            const { url } = JSON.parse((await readBody(req)) || "{}");
            await PluginManager.installPluginFromLocalFile(url);
            sendJson(res, { ok: true, plugins: PluginManager.delegates });
            return;
        }
        if (pathname === "/api/plugin/update-all" && req.method === "POST") {
            await PluginManager.updateAllPlugins();
            sendJson(res, { ok: true, plugins: PluginManager.delegates });
            return;
        }

        /* 调用插件方法 */
        if (pathname === "/api/plugin/call" && req.method === "POST") {
            const raw = await readBody(req);
            let payload: any;
            try {
                payload = JSON.parse(raw || "{}");
            } catch {
                sendJson(res, { error: "invalid json" }, 400);
                return;
            }
            const { hash, platform, method, args } = payload ?? {};
            if (!method) {
                sendJson(res, { error: "missing method" }, 400);
                return;
            }
            try {
                /**
                 * 走 ipcRenderer.invoke 而不是直接调 PluginManager：
                 * 桌面版的渲染进程也是这么调的，中间是 ipcMain 的 handler 表。
                 * 有些插件（如「把你的歌单带走」）会在加载时劫持那个 handler，
                 * 在取源失败时接管并跨平台兜底换源 —— 绕过 handler 表，
                 * 这条兜底链就断了（表现为「某些歌永远播不出来」）。
                 */
                const result = await ipcRenderer.invoke(
                    "@shared/plugin-manager/call-plugin-method",
                    {
                        hash,
                        platform,
                        method,
                        args: args ?? [],
                    },
                );
                /**
                 * 服务端在海外，网易云 / 酷狗这些平台会直接风控掉
                 * （网易云返回 code=-462，酷狗返回空）。
                 * 本地跑不出结果时，交给用户自己的桌面端再试一次 ——
                 * 桌面端在国内，插件全都正常。
                 */
                if (isEmptyResult(result) && hasOnlineClient()) {
                    console.log(
                        `[server] 本地没有结果（${platform}/${method}），走桌面端中继`,
                    );
                    const relayed = await relayPluginCall(
                        hash,
                        platform,
                        method,
                        args ?? [],
                    );
                    if (relayed !== null && !isEmptyResult(relayed)) {
                        sendJson(res, { result: relayed });
                        return;
                    }
                }
                sendJson(res, { result: result ?? null });
            } catch (e: any) {
                console.error("[server] 调用插件方法失败:", e);
                /* 本地报错（比如网易云的 -462）→ 同样交给桌面端 */
                if (hasOnlineClient()) {
                    const relayed = await relayPluginCall(
                        hash,
                        platform,
                        method,
                        args ?? [],
                    );
                    if (relayed !== null && !isEmptyResult(relayed)) {
                        sendJson(res, { result: relayed });
                        return;
                    }
                }
                sendJson(res, { error: String(e?.message || e) }, 500);
            }
            return;
        }

        /* 主题包 */
        if (pathname === "/api/theme/list" && req.method === "GET") {
            sendJson(res, await listThemePacks());
            return;
        }
        if (pathname === "/api/theme/current" && req.method === "GET") {
            sendJson(res, await getCurrentTheme());
            return;
        }
        if (pathname === "/api/theme/select" && req.method === "POST") {
            const { hash } = JSON.parse((await readBody(req)) || "{}");
            sendJson(res, await selectTheme(hash ?? null));
            return;
        }
        if (pathname === "/api/theme/css" && req.method === "GET") {
            const hash = url.searchParams.get("hash") ?? "";
            const css = await getThemeCss(hash);
            if (css === null) {
                sendJson(res, { error: "theme not found" }, 404);
                return;
            }
            res.writeHead(200, {
                "Content-Type": "text/css; charset=utf-8",
                "Cache-Control": "no-cache",
            });
            res.end(css);
            return;
        }
        if (pathname === "/api/theme/iframe" && req.method === "GET") {
            const hash = url.searchParams.get("hash") ?? "";
            const name = url.searchParams.get("name") ?? "";
            const html = await getThemeIframe(hash, name);
            if (html === null) {
                sendJson(res, { error: "theme file not found" }, 404);
                return;
            }
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-cache",
            });
            res.end(html);
            return;
        }
        if (pathname === "/api/theme/file" && req.method === "GET") {
            const hash = url.searchParams.get("hash") ?? "";
            const name = url.searchParams.get("name") ?? "";
            const file = await readThemeFile(hash, name);
            if (!file) {
                sendJson(res, { error: "theme file not found" }, 404);
                return;
            }
            res.writeHead(200, {
                "Content-Type":
                    mimeTypes[file.ext] || "application/octet-stream",
                "Content-Length": file.content.length,
                "Cache-Control": "no-cache",
            });
            res.end(file.content);
            return;
        }
        if (pathname === "/api/theme/install-remote" && req.method === "POST") {
            const { url: themeUrl } = JSON.parse((await readBody(req)) || "{}");
            if (!themeUrl) {
                sendJson(res, { error: "missing url" }, 400);
                return;
            }
            try {
                sendJson(res, await installRemoteThemePack(themeUrl));
            } catch (e: any) {
                sendJson(res, { error: String(e?.message || e) }, 500);
            }
            return;
        }
        if (pathname === "/api/theme/uninstall" && req.method === "POST") {
            const { hash } = JSON.parse((await readBody(req)) || "{}");
            sendJson(res, { ok: await uninstallThemePack(hash ?? "") });
            return;
        }

        /* 配置 */
        if (pathname === "/api/config" && req.method === "GET") {
            sendJson(res, AppConfig.getAllConfig());
            return;
        }
        if (pathname === "/api/config" && req.method === "POST") {
            const raw = await readBody(req);
            try {
                const patch = JSON.parse(raw || "{}");
                AppConfig.setConfig(patch);
                sendJson(res, { ok: true, config: AppConfig.getAllConfig() });
            } catch (e: any) {
                sendJson(res, { error: String(e?.message || e) }, 400);
            }
            return;
        }
        if (pathname === "/api/config/reset" && req.method === "POST") {
            AppConfig.reset();
            sendJson(res, { ok: true, config: AppConfig.getAllConfig() });
            return;
        }

        /* 语言包 */
        if (pathname === "/api/i18n/langs" && req.method === "GET") {
            const langDir = path.resolve(resDir, "lang");
            let langs: string[] = [];
            try {
                const files = await fsp.readdir(langDir);
                langs = files
                    .filter((it) => it.endsWith(".json"))
                    .map((it) => it.slice(0, -5));
            } catch {
                langs = [];
            }
            sendJson(res, { langs });
            return;
        }

        /* 全局上下文：桌面版由主进程同步给渲染进程，Web 版走 HTTP */
        if (pathname === "/api/global-context" && req.method === "GET") {
            sendJson(res, {
                appVersion: process.env.MUSICFREE_APP_VERSION || __APP_VERSION__,
                platform: "web",
                workersPath: {},
                appPath: {},
            });
            return;
        }

        if (pathname.startsWith("/lang/") && req.method === "GET") {
            const code = path.basename(pathname);
            const file = path.resolve(resDir, "lang", code);
            const langDir = path.resolve(resDir, "lang") + path.sep;
            if (!file.startsWith(langDir)) {
                res.writeHead(403);
                res.end("Forbidden");
                return;
            }
            const served = await serveStatic(res, file);
            if (!served) {
                res.writeHead(404);
                res.end("Not Found");
            }
            return;
        }

        /* 健康检查 */
        if (pathname === "/api/health") {
            sendJson(res, {
                ok: true,
                plugins: PluginManager.plugins.length,
                version: process.env.MUSICFREE_APP_VERSION || __APP_VERSION__,
            });
            return;
        }

        /* 静态资源 */
        if (req.method === "GET") {
            const target = resolveStatic(webRoot, pathname);
            if (target) {
                const cacheable = pathname.startsWith("/static/");
                const served = await serveStatic(res, target, cacheable);
                if (served) {
                    return;
                }
            }
            // SPA 回退：找不到的路径交给 index.html
            const index = path.resolve(webRoot, "index.html");
            const served = await serveStatic(res, index);
            if (!served) {
                res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
                res.end(
                    "Web 产物不存在，请先执行 npm run build:web\n" +
                        `期望目录：${webRoot}`,
                );
            }
            return;
        }

        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
    } catch (e: any) {
        console.error("[server] 处理请求出错:", e);
        if (!res.headersSent) {
            sendJson(res, { error: String(e?.message || e) }, 500);
        } else {
            res.end();
        }
    }
});

setupRuntime()
    .then(() => {
        server.listen(port, host, () => {
            console.log(`[server] MusicFree Web 已启动: http://${host}:${port}`);
            console.log(`[server] 前端目录: ${webRoot}`);
            if (!process.env.MUSICFREE_PROXY_ALLOWLIST) {
                console.warn(
                    "[server] 警告：未设置 MUSICFREE_PROXY_ALLOWLIST，音源代理对任意地址开放（仅建议自用）",
                );
            }
        });
    })
    .catch((e) => {
        console.error("[server] 初始化失败:", e);
        process.exit(1);
    });
