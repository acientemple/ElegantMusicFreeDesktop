/**
 * Electron 替身。
 *
 * 目的：让主进程那套 shared 模块（插件运行时、AppConfig、插件存储、cookie polyfill）
 * **一行不改**就能跑在纯 Node 服务里。Web 版服务端构建时把 `electron` 这个
 * import 别名指向本文件（见 config/webpack.server.config.ts）。
 *
 * 只实现被真正用到的 API，其余一律安全降级（no-op / 空实现）。
 */

import fs from "fs";
import os from "os";
import path from "path";

/** 服务端数据目录：配置、插件、插件存储都放这儿 */
export const dataDir = path.resolve(
    process.env.MUSICFREE_DATA_DIR || path.resolve(os.homedir(), ".musicfree-web"),
);

try {
    fs.mkdirSync(dataDir, { recursive: true });
} catch {
    // 目录建不出来时后面的写入会各自报错，不在这里中断
}

export const app = {
    isPackaged: false,
    name: "MusicFree",
    getVersion: () => process.env.MUSICFREE_APP_VERSION || "0.0.8",
    getName: () => "MusicFree",
    getLocale: () => process.env.MUSICFREE_LOCALE || "zh-CN",
    getAppPath: () => dataDir,
    getPath: (name: string) => {
        switch (name) {
            case "home":
                return os.homedir();
            case "temp":
                return os.tmpdir();
            case "downloads":
                return path.resolve(dataDir, "downloads");
            case "userData":
            case "appData":
            default:
                return dataDir;
        }
    },
    on: () => app,
    once: () => app,
    whenReady: () => Promise.resolve(),
    quit: (): void => undefined,
    exit: (): void => undefined,
    requestSingleInstanceLock: () => true,
};

/**
 * IPC 在服务端没有意义（调用直接走同进程的函数），
 * 这里保留空实现，好让 shared 模块的 setup() 不报错。
 */
export const ipcMain = {
    handle: (): void => undefined,
    handleOnce: (): void => undefined,
    on: (): void => undefined,
    once: (): void => undefined,
    removeHandler: (): void => undefined,
    removeAllListeners: (): void => undefined,
};

export const ipcRenderer = {
    invoke: () => Promise.resolve(undefined),
    send: (): void => undefined,
    on: (): void => undefined,
    removeAllListeners: (): void => undefined,
};

/*#region cookie jar -------------------------------*/

interface ICookie {
    name: string;
    value: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    expirationDate?: number;
}

/** host -> cookie 名 -> cookie */
const cookieStore = new Map<string, Map<string, ICookie>>();

function hostOf(url: string) {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

export const session = {
    defaultSession: {
        cookies: {
            async set(details: ICookie & { url?: string }) {
                const host = hostOf(details.url || details.domain || "");
                if (!host) {
                    return;
                }
                const bucket = cookieStore.get(host) ?? new Map<string, ICookie>();
                bucket.set(details.name, { ...details });
                cookieStore.set(host, bucket);
            },
            async get(details: { url?: string }) {
                const host = hostOf(details.url || "");
                const bucket = cookieStore.get(host);
                if (!bucket) {
                    return [];
                }
                return Array.from(bucket.values());
            },
            async remove(details: { url?: string; name?: string }) {
                const host = hostOf(details.url || "");
                cookieStore.get(host)?.delete(details.name || "");
            },
            async flushStore() {
                // 内存 jar 不落盘：服务端重启后插件需要重新登录，这是已知取舍
            },
        },
    },
};

/*#endregion*/

/** 主窗口之类的 Electron 窗口在服务端不存在，给个空壳避免 import 失败 */
export class BrowserWindow {
    webContents = {
        send: (): void => undefined,
        openDevTools: (): void => undefined,
    };
    isDestroyed = () => false;
    on = () => this;
    show = (): void => undefined;
    hide = (): void => undefined;
    close = (): void => undefined;
}

export const dialog = {
    showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] as string[] }),
    showSaveDialog: () => Promise.resolve({ canceled: true, filePath: undefined }),
    showMessageBox: () => Promise.resolve({ response: 0 }),
};

export const shell = {
    openExternal: () => Promise.resolve(),
    openPath: () => Promise.resolve(""),
};

export const globalShortcut = {
    register: () => true,
    unregister: (): void => undefined,
    unregisterAll: (): void => undefined,
    isRegistered: () => false,
};

export const Menu = {
    buildFromTemplate: (template: unknown) => template,
    setApplicationMenu: (): void => undefined,
};

export const Tray = class {
    setToolTip = (): void => undefined;
    setContextMenu = (): void => undefined;
    on = (): void => undefined;
    destroy = (): void => undefined;
};

export default {
    app,
    ipcMain,
    ipcRenderer,
    session,
    BrowserWindow,
    dialog,
    shell,
    globalShortcut,
    Menu,
    Tray,
};
