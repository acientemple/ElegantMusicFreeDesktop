/**
 * Web 版前端入口。
 *
 * 导入顺序有讲究：./bridge 必须排在最前面。
 *
 * 它把 `window["@shared/xxx"]` 这些能力装上，而 `src/shared/*\/renderer.ts`
 * 那层适配器是在**模块求值时**就去取这个对象的 —— 桥装晚了就会拿到 undefined。
 */

import "./bridge";

import ReactDOM from "react-dom/client";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import "./styles.scss";

import AppConfig from "@shared/app-config/renderer";
import PluginManager from "@shared/plugin-manager/renderer";
import { setupI18n } from "@shared/i18n/renderer";
import trackPlayer from "@renderer/core/track-player";
import MusicSheet from "@renderer/core/music-sheet";
import { setupMusicMeta } from "@renderer/core/music-meta";
import { setupMusicMv } from "@renderer/core/music-mv";
import { setupMusicDuration } from "@renderer/core/music-duration";
import { toastDuration } from "@/common/constant";

import App from "./app";
import { migrateLocalLibrary } from "./migrate";

async function bootstrap() {
    // 配置先行：插件列表、默认音质这些都从配置里读
    await AppConfig.setup();
    await setupI18n();

    // 把浏览器里旧的 Dexie 歌单搬到服务端（必须在读歌单之前）
    await migrateLocalLibrary();

    await PluginManager.setup();
    await trackPlayer.setup();
    await Promise.all([
        MusicSheet.frontend.setupMusicSheets(),
        setupMusicMeta(),
        setupMusicMv(),
        setupMusicDuration(),
    ]);

    /**
     * 调试入口。
     *
     * 桌面版的渲染进程靠 preload 暴露能力，Web 版没有这一层，
     * 把播放器挂到 window 上，排查问题（看当前播放、强制换源）时方便些。
     */
    (window as any).musicfree = { trackPlayer };

    const root = document.getElementById("root");
    if (!root) {
        throw new Error("找不到 #root 挂载点");
    }
    ReactDOM.createRoot(root).render(
        <>
            <App></App>
            <ToastContainer
                draggable={false}
                closeOnClick={false}
                limit={5}
                pauseOnFocusLoss={false}
                hideProgressBar
                autoClose={toastDuration.short}
                newestOnTop
                position="top-center"
            ></ToastContainer>
        </>,
    );
}

bootstrap().catch((e) => {
    console.error("[web] 启动失败", e);
    const root = document.getElementById("root");
    if (root) {
        root.textContent = `启动失败：${e?.message ?? e}`;
    }
});
