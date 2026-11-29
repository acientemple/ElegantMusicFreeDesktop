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
} from "./import-from-server";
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

    // 歌单存在浏览器的 IndexedDB 里。换设备（比如从电脑换到 iPhone）时本地是空的，
    // 第一次启动从服务端拉一次，之后靠标记不再重复。
    await autoImportLibraryFromServer();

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

/** 自动从服务端导入歌单的标记（导入过一次就不重复了） */
const SERVER_IMPORT_FLAG = "musicfree-web.imported-from-server";

/**
 * 第一次启动时从服务端把歌单拉进本地。
 *
 * 歌单最终存在浏览器的 IndexedDB 里（这样服务端可以做成无状态的，
 * 部署到免费 PaaS 不用挂盘）。但换设备时本地是空的，
 * 服务端那份（从桌面版同步过去的）还在，得把它拉回来。
 *
 * 只做一次，之后靠 localStorage 标记不再重复 ——
 * 用户想再导入可以用侧边栏里的「从服务器导入歌单」。
 */
async function autoImportLibraryFromServer() {
    try {
        if (localStorage.getItem(SERVER_IMPORT_FLAG)) {
            return;
        }
        // 先探一下服务端有没有东西，别白拉一次
        const status = await fetchServerLibraryStatus();
        if (!status?.initialized || !status.sheetCount) {
            localStorage.setItem(SERVER_IMPORT_FLAG, "1");
            return;
        }
        const result = await importLibraryFromServer();
        // 导入完要刷新歌单列表的内存缓存
        await MusicSheet.frontend.setupMusicSheets();
        localStorage.setItem(SERVER_IMPORT_FLAG, "1");
        console.log(
            `[web] 已从服务端导入歌单：${result.sheets} 个歌单 / ${result.music} 首歌`,
        );
    } catch (e) {
        console.error("[web] 从服务端导入歌单失败", e);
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
