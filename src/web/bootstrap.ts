/**
 * Web 版启动流程。
 *
 * 与桌面版 `src/renderer/document/bootstrap.ts` 的差异：
 *
 * - 没有本地音乐（要扫磁盘）、没有下载器（要写磁盘）
 * - 没有拖放导入本地文件
 * - 歌单存在浏览器的 IndexedDB 里（复用桌面版的 Dexie 实现），
 *   第一次启动会从服务端拉一次（换设备时本地是空的）
 *
 * 其余（播放器、插件、歌词、快捷键、命令表）与桌面版共用同一份实现。
 */

import { setAutoFreeze } from "immer";

import AppConfig from "@shared/app-config/renderer";
import { setupI18n } from "@shared/i18n/renderer";
import PluginManager from "@shared/plugin-manager/renderer";
import ServiceManager from "@shared/service-manager/renderer";
import shortCut from "@shared/short-cut/renderer";
import ThemePack from "@shared/themepack/renderer";

import { setupCommandAndEvents } from "@renderer/document/commands";
import MusicSheet from "@renderer/core/music-sheet";
import { setupMusicDuration } from "@renderer/core/music-duration";
import { setupMusicMeta } from "@renderer/core/music-meta";
import { setupMusicMv } from "@renderer/core/music-mv";
import { setupRecentlyPlaylist } from "@renderer/core/recently-playlist";
import trackPlayer from "@renderer/core/track-player";
import { startVisualizationService } from "@renderer/core/visualization";
import { initVisualizationOverlay } from "@renderer/core/visualization/overlay-store";

import {
    fetchServerLibraryStatus,
    importLibraryFromServer,
    pushLibraryToServer,
} from "./import-from-server";
import { decideSyncAction } from "./sync/pure";
import { setupAudioUnlock } from "./audio-unlock";

setAutoFreeze(false);

export default async function () {
    await Promise.all([
        AppConfig.setup(),
        PluginManager.setup(),
    ]);

    await Promise.all([
        MusicSheet.frontend.setupMusicSheets(),
        trackPlayer.setup(),
        setupMusicMeta(),
        setupMusicMv(),
        setupMusicDuration(),
    ]);

    // 歌单存在浏览器的 IndexedDB 里。跟服务端对一次账：
    // 服务端更新了就导入，服务端空了就把本地的推回去（它没有持久盘）。
    await syncLibraryWithServer();

    await setupI18n();
    ThemePack.setupThemePacks();
    shortCut.setup();
    clearDefaultBehavior();
    setupCommandAndEvents();
    setupDeviceChange();
    setupRecentlyPlaylist();
    // 音乐可视化：桌面版是独立窗口，网页版是页内浮层，
    // 但分析器与取帧通道是同一套，网页端的 message-bus 形状兼容
    startVisualizationService();
    // 可视化浮层的显隐跟着配置走，与桌面版的独立窗口一个语义
    initVisualizationOverlay(!!AppConfig.getConfig("visualization.enabled"));
    // iOS Safari 的音频解锁：第一次用户手势时建 AudioContext、重试被拦下的播放
    setupAudioUnlock();
    // 音源代理在服务端本体上，这里只是登记一下
    ServiceManager.setup();

    // 自动更新插件
    if (AppConfig.getConfig("plugin.autoUpdatePlugin")) {
        const lastUpdated = +(localStorage.getItem("pluginLastupdatedTime") || 0);
        const now = Date.now();
        if (Math.abs(now - lastUpdated) > 86400000) {
            localStorage.setItem("pluginLastupdatedTime", `${now}`);
            PluginManager.updateAllPlugins();
        }
    }
}

/**
 * 记着「上次同步时服务端的版本号」。
 *
 * 以前这里记的是一个布尔标记（导入过就不再导），
 * 结果桌面版后来推的新歌单永远进不了网页版 ——
 * 现在记版本号，服务端变过了才重新导入。
 */
const SERVER_SYNC_VERSION_KEY = "musicfree-web.server-library-version";

/** 老版本用的一次性标记，留着只会挡路，清掉 */
const LEGACY_IMPORT_FLAG = "musicfree-web.imported-from-server";

function readLastSyncedVersion(): number | null {
    const raw = localStorage.getItem(SERVER_SYNC_VERSION_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
}

function writeLastSyncedVersion(version: number | null) {
    if (version === null) {
        localStorage.removeItem(SERVER_SYNC_VERSION_KEY);
        return;
    }
    localStorage.setItem(SERVER_SYNC_VERSION_KEY, String(version));
}

/** 本地一共有多少首歌 */
function countLocalMusic(): number {
    return MusicSheet.frontend
        .getAllSheets()
        .reduce((sum, sheet) => sum + (sheet.musicList?.length ?? 0), 0);
}

/**
 * 启动时跟服务端对一次账。
 *
 * 服务端那份共享库在 Render 免费层**没有持久磁盘**（每次重新部署都被清空），
 * 网页版的歌单在浏览器的 IndexedDB 里 —— 两边是互为备份的关系。
 *
 * 所以：
 * - 服务端有歌单、且比我们上次同步时更新 → 导入
 * - 服务端是空的（比如刚被部署清空）→ 把本地推回去
 *
 * 判定逻辑在 `sync/pure.ts`（纯函数，有单测）。
 */
async function syncLibraryWithServer() {
    try {
        localStorage.removeItem(LEGACY_IMPORT_FLAG);
        const status = await fetchServerLibraryStatus();
        const serverEmpty = !status?.initialized || !status.sheetCount;
        const action = decideSyncAction({
            serverEmpty,
            serverUpdatedAt: serverEmpty ? null : (status?.updatedAt ?? null),
            lastSyncedUpdatedAt: readLastSyncedVersion(),
            localMusicCount: countLocalMusic(),
        });

        if (action === "push") {
            const result = await pushLibraryToServer();
            if (result.pushed) {
                /**
                 * 回推之后服务端的版本号变了，重新取一次记下来 ——
                 * 不然下次打开会白导一次（导的还是自己的数据）。
                 */
                const after = await fetchServerLibraryStatus();
                writeLastSyncedVersion(after?.updatedAt ?? null);
                console.log("[web] 服务端没有歌单，已把本地歌单推回去");
            }
            return;
        }

        if (action === "import") {
            const result = await importLibraryFromServer();
            // 导入完要刷新歌单列表的内存缓存
            await MusicSheet.frontend.setupMusicSheets();
            writeLastSyncedVersion(status?.updatedAt ?? null);
            console.log(
                `[web] 已从服务端导入歌单：${result.sheets} 个歌单 / ${result.music} 首歌`,
            );
        }
    } catch (e) {
        console.error("[web] 与服务端同步歌单失败", e);
    }
}

/** 空格键会滚动页面，这里挡掉 */
function clearDefaultBehavior() {
    const killSpaceBar = function (evt: any) {
        const target = evt.target || {},
            isInput =
                "INPUT" == target.tagName ||
                "TEXTAREA" == target.tagName ||
                "SELECT" == target.tagName ||
                "EMBED" == target.tagName;

        if (isInput || !target.tagName) return;

        if (
            target &&
            target.getAttribute &&
            target.getAttribute("role") === "textbox"
        )
            return;

        if (evt.keyCode === 32) {
            evt.preventDefault();
        }
    };

    document.addEventListener("keydown", killSpaceBar, false);
}

/** 音频设备插拔 */
async function setupDeviceChange() {
    const getAudioDevices = async () =>
        await navigator.mediaDevices.enumerateDevices().catch(() => []);
    let devices = (await getAudioDevices()) || [];

    navigator.mediaDevices.ondevicechange = async () => {
        const newDevices = await getAudioDevices();
        if (
            newDevices.length < devices.length &&
            AppConfig.getConfig("playMusic.whenDeviceRemoved") === "pause"
        ) {
            trackPlayer.pause();
        }
        devices = newDevices;
    };
}
