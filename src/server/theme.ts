/**
 * 服务端的主题包管理。
 *
 * 桌面版的主题包是磁盘上的目录（`userData/musicfree-themepacks/<名字>/`），
 * 由 preload 读 `index.css` 注入页面。Web 版没有 preload，
 * 改成：**服务端管文件，浏览器只拿 CSS 和静态资源**。
 *
 * 对外接口（`src/web/bridge.ts` 的 `@shared/themepack` 用）：
 *
 * - `GET  /api/theme/list`        所有已安装主题
 * - `GET  /api/theme/current`     当前选中的主题
 * - `POST /api/theme/select`      切换主题
 * - `GET  /api/theme/css`         主题 CSS（`@/` 别名已替换成可访问的 URL）
 * - `GET  /api/theme/file`        主题包里的静态资源（图片、iframe 页面）
 * - `GET  /api/theme/iframe`      iframe 页面（`@/` 别名已替换）
 * - `POST /api/theme/install-remote`  从远程地址安装（.mftheme 是 zip）
 * - `POST /api/theme/uninstall`   卸载
 */

import CryptoJS from "crypto-js";
import fs from "fs/promises";
import path from "path";
import { rimraf } from "rimraf";
import unzipper from "unzipper";

import { dataDir } from "./stubs/electron.ts";

/** 主题包根目录 */
const themePackBasePath = path.resolve(dataDir, "./musicfree-themepacks");

/** 当前选中主题的状态文件 */
const themeStatePath = path.resolve(dataDir, "./theme-state.json");

/** 仓库自带的主题包（首次启动时拷过去） */
const builtinThemePath = path.resolve(__dirname, "../../themepacks");

/** 主题包里 iframe 的挂载位置 */
const IFRAME_SLOTS = [
    "app",
    "header",
    "body",
    "music-bar",
    "side-bar",
    "page",
] as const;

/*#region 工具 ----------------------------------------------*/

function ensureBasePath() {
    return fs.mkdir(themePackBasePath, { recursive: true });
}

/** 主题包里某个文件的可访问 URL */
export function themeFileUrl(hash: string, name: string) {
    return `/api/theme/file?hash=${encodeURIComponent(
        hash,
    )}&name=${encodeURIComponent(name)}`;
}

/** 主题包里的相对路径 → 去掉 `@/` 前缀 */
function stripAlias(relative: string) {
    return relative.replace(/^@\//, "");
}

/**
 * 解析一个主题包目录。
 *
 * 根目录必须直接放 `config.json` + `index.css`（多一层目录就认不出来）。
 */
async function parseThemePack(
    dir: string,
): Promise<ICommon.IThemePack | null> {
    try {
        const files = await fs.readdir(dir);
        if (
            !files.includes("config.json") ||
            !files.includes("index.css")
        ) {
            return null;
        }
        const rawConfig = await fs.readFile(
            path.resolve(dir, "config.json"),
            "utf-8",
        );
        const jsonData = JSON.parse(rawConfig);
        const hash = CryptoJS.MD5(rawConfig).toString(CryptoJS.enc.Hex);

        const preview = jsonData.preview?.startsWith?.("#")
            ? jsonData.preview
            : jsonData.preview
                ? themeFileUrl(hash, stripAlias(jsonData.preview))
                : "";

        return {
            ...jsonData,
            hash,
            preview,
            // 路径在 Web 版没有意义，用 hash 代替（卸载、更新都按 hash 走）
            path: hash,
        } as ICommon.IThemePack;
    } catch (e) {
        console.warn("[theme] 解析主题包失败", dir, e);
        return null;
    }
}

/*#endregion*/

/*#region 状态 ------------------------------------------------*/

/** 当前选中的主题 hash */
async function readCurrentHash(): Promise<string | null> {
    try {
        const raw = await fs.readFile(themeStatePath, "utf-8");
        const data = JSON.parse(raw);
        return data?.currentHash ?? null;
    } catch {
        return null;
    }
}

async function writeCurrentHash(hash: string | null) {
    await fs.writeFile(
        themeStatePath,
        JSON.stringify({ currentHash: hash }, null, 2),
        "utf-8",
    );
}

/*#endregion*/

/*#region 对外接口 --------------------------------------------*/

export async function listThemePacks(): Promise<ICommon.IThemePack[]> {
    await ensureBasePath();
    let dirNames: string[] = [];
    try {
        dirNames = await fs.readdir(themePackBasePath);
    } catch {
        return [];
    }
    const result: ICommon.IThemePack[] = [];
    for (const dirName of dirNames) {
        const parsed = await parseThemePack(
            path.resolve(themePackBasePath, dirName),
        );
        if (parsed) {
            result.push(parsed);
        }
    }
    return result;
}

export async function getCurrentTheme(): Promise<ICommon.IThemePack | null> {
    const hash = await readCurrentHash();
    if (!hash) {
        return null;
    }
    const all = await listThemePacks();
    return all.find((it) => it.hash === hash) ?? null;
}

export async function selectTheme(
    hash: string | null,
): Promise<ICommon.IThemePack | null> {
    await writeCurrentHash(hash);
    return await getCurrentTheme();
}

/** 按 hash 找到主题包所在目录 */
async function findThemeDir(hash: string): Promise<string | null> {
    await ensureBasePath();
    let dirNames: string[] = [];
    try {
        dirNames = await fs.readdir(themePackBasePath);
    } catch {
        return null;
    }
    for (const dirName of dirNames) {
        const dir = path.resolve(themePackBasePath, dirName);
        const parsed = await parseThemePack(dir);
        if (parsed?.hash === hash) {
            return dir;
        }
    }
    return null;
}

/**
 * 主题的 CSS。
 *
 * CSS 里的 `@/` 指的是主题包内部目录（图片、字体等），
 * 这里替换成 `/api/theme/file` 的 URL，浏览器就能直接取。
 */
export async function getThemeCss(hash: string): Promise<string | null> {
    const dir = await findThemeDir(hash);
    if (!dir) {
        return null;
    }
    try {
        const raw = await fs.readFile(path.resolve(dir, "index.css"), "utf-8");
        return raw.replaceAll("@/", `/api/theme/file?hash=${encodeURIComponent(hash)}&name=`);
    } catch {
        return null;
    }
}

/** 主题包里的静态资源 */
export async function readThemeFile(
    hash: string,
    name: string,
): Promise<{ content: Buffer; ext: string } | null> {
    const dir = await findThemeDir(hash);
    if (!dir) {
        return null;
    }
    // 主题包内的相对路径：先按 posix 规范化再去掉开头的 /，
    // `..` 会被 normalize 消解掉，天然挡住路径穿越
    const normalized = path.posix
        .normalize("/" + String(name ?? "").replace(/\\/g, "/"))
        .replace(/^\/+/, "");
    const target = path.resolve(dir, normalized);
    const dirWithSep = dir.endsWith(path.sep) ? dir : dir + path.sep;
    // 阻止路径穿越
    if (!target.startsWith(dirWithSep)) {
        return null;
    }
    try {
        const content = await fs.readFile(target);
        return { content, ext: path.extname(target).toLowerCase() };
    } catch {
        return null;
    }
}

/**
 * iframe 页面。
 *
 * 桌面版是把 HTML 读出来写进 iframe 的 document，
 * Web 版改成直接给一个 URL，iframe 的 src 指向它。
 * 里面的 `@/` 别名同样替换成可访问的 URL。
 */
export async function getThemeIframe(
    hash: string,
    name: string,
): Promise<string | null> {
    const file = await readThemeFile(hash, name);
    if (!file) {
        return null;
    }
    const raw = file.content.toString("utf-8");
    return raw.replaceAll(
        "@/",
        `/api/theme/file?hash=${encodeURIComponent(hash)}&name=`,
    );
}

/** 从远程地址安装主题包（.mftheme 是 zip） */
export async function installRemoteThemePack(
    remoteUrl: string,
): Promise<ICommon.IThemePack | null> {
    await ensureBasePath();
    const resp = await fetch(remoteUrl);
    if (!resp.ok) {
        throw new Error(`下载失败：${resp.status}`);
    }
    const buffer = Buffer.from(await resp.arrayBuffer());

    const cacheFolder = path.resolve(
        themePackBasePath,
        `remote-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    try {
        const extractor = unzipper.Extract({ path: cacheFolder });
        await new Promise<void>((resolve, reject) => {
            extractor.on("error", reject);
            extractor.on("close", () => resolve());
            extractor.end(buffer);
        });
        // zip 里可能多一层目录，往下找一层
        let target = cacheFolder;
        const entries = await fs.readdir(cacheFolder);
        if (entries.length === 1) {
            const sub = path.resolve(cacheFolder, entries[0]);
            const stat = await fs.stat(sub);
            if (stat.isDirectory()) {
                target = sub;
            }
        }
        const parsed = await parseThemePack(target);
        if (!parsed) {
            await rimraf(cacheFolder);
            return null;
        }
        return parsed;
    } catch (e) {
        await rimraf(cacheFolder);
        throw e;
    }
}

/** 卸载主题包 */
export async function uninstallThemePack(hash: string): Promise<boolean> {
    const dir = await findThemeDir(hash);
    if (!dir) {
        return false;
    }
    await rimraf(dir);
    const current = await readCurrentHash();
    if (current === hash) {
        await writeCurrentHash(null);
    }
    return true;
}

/**
 * 首次启动时把仓库自带的主题包拷过去。
 *
 * 服务端的数据目录是另一处（默认 ~/.musicfree-web），
 * 不然用户在网页版里看不到那三套自带主题。
 */
export async function seedBuiltinThemes() {
    try {
        await ensureBasePath();
        const existing = await fs.readdir(themePackBasePath);
        if (existing.length) {
            return;
        }
        const entries = await fs.readdir(builtinThemePath, {
            withFileTypes: true,
        });
        let count = 0;
        for (const entry of entries) {
            if (!entry.isDirectory()) {
                continue;
            }
            await fs.cp(path.resolve(builtinThemePath, entry.name), path.resolve(themePackBasePath, entry.name), {
                recursive: true,
            });
            count++;
        }
        if (count) {
            console.log(`[server] 已导入 ${count} 个内置主题：${builtinThemePath}`);
        }
    } catch (e) {
        console.warn("[server] 导入内置主题失败", e);
    }
}

export { IFRAME_SLOTS };
