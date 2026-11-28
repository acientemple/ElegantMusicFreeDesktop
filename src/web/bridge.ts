/**
 * Web 版的前端桥。
 *
 * 桌面版里，渲染进程能用的能力是 preload 用 `contextBridge.exposeInMainWorld`
 * 挂到 window 上的（`window["@shared/app-config"]` 之类）。
 * 浏览器里没有 preload，这一层改成**直接请求服务端 HTTP 接口**。
 *
 * 关键约束：**暴露的名字和形状必须与 preload 完全一致**。
 * `src/shared/*\/renderer.ts` 那层适配器是业务代码唯一的入口，
 * 它只认 `window["@shared/xxx"]` 的形状 —— 形状对了，那 12 个适配器一行都不用改。
 *
 * 这个模块必须在任何 `@shared/*\/renderer` 被 import 之前求值，
 * 所以 web 入口文件里它是第一个 import。
 */

import type { IAppConfig } from "@/types/app-config";
import { ServiceName } from "@shared/service-manager/common";

/*#region HTTP 小工具 -------------------------------------------*/

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, init);
    let payload: any = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) {
        throw new Error(
            payload?.error ??
                `${response.status} ${response.statusText} (${path})`,
        );
    }
    return payload as T;
}

function postJson<T>(path: string, body?: unknown): Promise<T> {
    return requestJson<T>(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
    });
}

/*#endregion*/

/*#region app-config --------------------------------------------*/

/**
 * 服务端返回的完整配置。
 * 桌面版是主进程推 patch，这里直接留一份快照给 i18n 之类的模块用。
 */
let configSnapshot: IAppConfig = {};

const configCallbacks = new Set<(patch: IAppConfig) => void>();

function notifyConfig(patch: IAppConfig) {
    configSnapshot = { ...configSnapshot, ...patch };
    for (const callback of configCallbacks) {
        callback(configSnapshot);
    }
}

const appConfigMod = {
    async syncConfig(): Promise<IAppConfig> {
        configSnapshot = await requestJson<IAppConfig>("/api/config");
        return configSnapshot;
    },
    setConfig(config: IAppConfig) {
        // 桌面版这里是 fire-and-forget，改动由主进程推回来
        postJson<{ config: IAppConfig }>("/api/config", config)
            .then((result) => {
                notifyConfig(result?.config ?? config);
            })
            .catch((e) => console.error("[web] 保存配置失败", e));
    },
    onConfigUpdate(callback: (patch: IAppConfig) => void) {
        configCallbacks.add(callback);
    },
    reset() {
        postJson<{ config: IAppConfig }>("/api/config/reset")
            .then((result) => {
                notifyConfig(result?.config ?? {});
            })
            .catch((e) => console.error("[web] 重置配置失败", e));
    },
};

/*#endregion*/

/*#region i18n ----------------------------------------------------*/

function pickLanguage(available: string[]): string {
    const configured = configSnapshot?.["normal.language"];
    if (configured && available.includes(configured)) {
        return configured;
    }
    const browser = navigator.language;
    if (available.includes(browser)) {
        return browser;
    }
    const short = browser.split("-")[0];
    const matched = available.find((it) => it.startsWith(short));
    if (matched) {
        return matched;
    }
    return available.find((it) => it.includes("zh")) ?? available[0] ?? "zh-CN";
}

async function loadLangContent(lang: string): Promise<any> {
    // 语言包里有 $alias 的话指向另一份语言包，跟着跳一次
    const content = await requestJson<any>(`/lang/${lang}.json`);
    if (content?.["$alias"]) {
        return requestJson<any>(`/lang/${content["$alias"]}.json`);
    }
    return content;
}

const i18nMod = {
    async setupLang() {
        const { langs } = await requestJson<{ langs: string[] }>(
            "/api/i18n/langs",
        );
        const available = langs?.length ? langs : ["zh-CN"];
        const lang = pickLanguage(available);
        const content = await loadLangContent(lang);
        return { allLangs: available, lang, content };
    },
    async changeLang(lang: string) {
        const content = await loadLangContent(lang);
        return { lang, content };
    },
};

/*#endregion*/

/*#region plugin-manager ------------------------------------------*/

let pluginUpdatedCallback:
    | ((plugins: IPlugin.IPluginDelegate[]) => void)
    | undefined;

let pluginSnapshot = "";

async function fetchPlugins(): Promise<IPlugin.IPluginDelegate[]> {
    const plugins = await requestJson<IPlugin.IPluginDelegate[]>(
        "/api/plugins",
    );
    const snapshot = JSON.stringify(plugins);
    if (snapshot !== pluginSnapshot) {
        pluginSnapshot = snapshot;
        pluginUpdatedCallback?.(plugins);
    }
    return plugins;
}

const pluginManagerMod = {
    onPluginUpdated(
        callback: (plugins: IPlugin.IPluginDelegate[]) => void,
    ) {
        pluginUpdatedCallback = callback;
    },
    async callPluginMethod<T extends keyof IPlugin.IPluginInstanceMethods>(
        pluginDelegate: { platform?: string; hash?: string },
        method: T,
        ...args: Parameters<IPlugin.IPluginInstanceMethods[T]>
    ): Promise<ReturnType<IPlugin.IPluginInstanceMethods[T]>> {
        const { result } = await postJson<{
            result: ReturnType<IPlugin.IPluginInstanceMethods[T]>;
        }>("/api/plugin/call", {
            hash: pluginDelegate.hash,
            platform: pluginDelegate.platform,
            method,
            args,
        });
        return result;
    },
    async reloadPlugins() {
        await fetchPlugins();
    },
    async uninstallPlugin(hash: string) {
        await postJson("/api/plugin/uninstall", { hash });
        await fetchPlugins();
    },
    async updateAllPlugins() {
        await postJson("/api/plugin/update-all");
        await fetchPlugins();
    },
    async installPluginFromRemote(url: string) {
        await postJson("/api/plugin/install-remote", { url });
        await fetchPlugins();
    },
    async installPluginFromLocal(url: string) {
        await postJson("/api/plugin/install-local", { url });
        await fetchPlugins();
    },
};

/*#endregion*/

/*#region service-manager -----------------------------------------*/

/**
 * 音源代理。
 *
 * 桌面版是 fork 出来的独立进程（127.0.0.1:52735），
 * Web 版把代理放在服务端本体（/api/proxy），这样**同源**：
 * 浏览器直接引用，hls.js 也不用另外配 CORS。
 */
const serviceManagerMod = {
    async setup() {
        // Web 版没有独立服务进程，代理地址是固定的
    },
    getServiceHost(serviceName: ServiceName) {
        if (serviceName === ServiceName.RequestForwarder) {
            return `${window.location.origin}/api/proxy`;
        }
        return null;
    },
};

/*#endregion*/

/*#region global-context -----------------------------------------*/

let globalContext: any = null;

const globalContextMod = {
    getGlobalContext() {
        if (!globalContext) {
            globalContext = {
                appVersion: "0.0.0",
                platform: "web",
                workersPath: {},
                appPath: {},
            };
        }
        return globalContext;
    },
};

/*#endregion*/

/*#region utils（桌面版是 preload 暴露的一堆本地能力）------------*/

const utilsMod = {
    fs: {
        writeFile: async (): Promise<void> => {
            throw new Error("Web 版不支持写入本地文件");
        },
        readFile: async (): Promise<string> => {
            throw new Error("Web 版不支持读取本地文件");
        },
        isFile: async (): Promise<boolean> => false,
        isFolder: async (): Promise<boolean> => false,
        rimraf: (async (): Promise<void> => undefined) as any,
        addFileScheme: (filePath: string): string => filePath,
    },
    app: {
        exitApp: (): void => undefined,
        getPath: async (): Promise<string> => "",
        checkUpdate: async (): Promise<any> => null as any,
        clearCache: (): void => undefined,
        getCacheSize: async (): Promise<number> => 0,
    },
    appWindow: {
        minMainWindow: (): void => undefined,
        showMainWindow: (): void => undefined,
        setLyricWindow: (): void => undefined,
        setMinimodeWindow: (): void => undefined,
        setVisualizationWindow: (): void => undefined,
        setLyricWindowLock: (): void => undefined,
        ignoreMouseEvent: (): void => undefined,
        toggleMainWindowVisible: (): void => undefined,
        toggleMainWindowMaximize: (): void => undefined,
    },
    shell: {
        openExternal: (url: string): void => {
            window.open(url, "_blank");
        },
        openPath: (): void => undefined,
        showItemInFolder: async (): Promise<boolean> => false,
    },
    dialog: {
        showOpenDialog: async (): Promise<any> =>
            ({ canceled: true, filePaths: [] }) as any,
        showSaveDialog: async (): Promise<any> =>
            ({ canceled: true, filePath: "" }) as any,
    },
    updater: {
        download: async (): Promise<{ filePath: string }> => {
            throw new Error("Web 版不支持自动更新");
        },
        cancelDownload: async (): Promise<void> => undefined,
        install: async (): Promise<{ ok: boolean; logPath: string }> => ({
            ok: false,
            logPath: "",
        }),
        getLastResult: async (): Promise<string | null> => null,
        onProgress: (): (() => void) => (): void => undefined,
        onStatus: (): (() => void) => (): void => undefined,
    },
};

/*#endregion*/

/*#region window.path 垫片 ----------------------------------------*/

/**
 * preload 把 Node 的 path 模块整个挂上来了，
 * 渲染进程里真正用到的只有 `extname`（判断音源格式）。
 * 这里补一个够用的实现，省得为一个函数引一整个 polyfill。
 */
function extname(filePath: string): string {
    const normalized = String(filePath ?? "").replace(/\\/g, "/");
    const base = normalized.slice(normalized.lastIndexOf("/") + 1);
    const dot = base.lastIndexOf(".");
    if (dot <= 0) {
        return "";
    }
    return base.slice(dot);
}

/*#endregion*/

/*#region 安装 ----------------------------------------------------*/

export function installWebBridge() {
    const w = window as any;
    w["@shared/app-config"] = appConfigMod;
    w["@shared/i18n"] = i18nMod;
    w["@shared/plugin-manager"] = pluginManagerMod;
    w["@shared/service-manager"] = serviceManagerMod;
    w["@shared/global-context"] = globalContextMod;
    w["@shared/utils"] = utilsMod;

    // path：只补渲染进程真正用到的那部分
    w.path = {
        extname,
        basename: (p: string) => String(p ?? "").replace(/\\/g, "/").split("/").pop() ?? "",
        dirname: (p: string) => {
            const normalized = String(p ?? "").replace(/\\/g, "/");
            const index = normalized.lastIndexOf("/");
            return index <= 0 ? "/" : normalized.slice(0, index);
        },
        join: (...parts: string[]) =>
            parts
                .filter(Boolean)
                .join("/")
                .replace(/\/{2,}/g, "/"),
        sep: "/",
    };

    // 全局上下文：异步补上真实版本号
    requestJson<any>("/api/global-context")
        .then((ctx) => {
            globalContext = ctx;
        })
        .catch(() => undefined);

    // 插件列表轮询：桌面版是主进程推事件，Web 版用轮询代替
    window.setInterval(() => {
        fetchPlugins().catch(() => undefined);
    }, 5000);
}

installWebBridge();
