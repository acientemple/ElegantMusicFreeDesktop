/**
 * Web 版启动流程。
 *
 * 与桌面版 `src/renderer/document/bootstrap.ts` 的差异：
 *
 * - 没有本地音乐（要扫磁盘）、没有下载器（要写磁盘）
 * - 没有拖放导入本地文件
 * - 歌单数据在服务端（阶段 2 之后），由 `migrateLocalLibrary` 负责首次迁移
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

import { migrateLocalLibrary } from "./migrate";

setAutoFreeze(false);

export default async function () {
    await Promise.all([
        AppConfig.setup(),
        PluginManager.setup(),
    ]);

    // 把浏览器里旧的 Dexie 歌单搬到服务端（必须在读歌单之前）
    await migrateLocalLibrary();

    await Promise.all([
        MusicSheet.frontend.setupMusicSheets(),
        trackPlayer.setup(),
        setupMusicMeta(),
        setupMusicMv(),
        setupMusicDuration(),
    ]);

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
