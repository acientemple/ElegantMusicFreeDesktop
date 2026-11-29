/**
 * Web 版前端入口。
 *
 * 导入顺序有讲究：./bridge 必须排在最前面。
 *
 * 它把 `window["@shared/xxx"]` 这些能力装上，而 `src/shared/*\/renderer.ts`
 * 那层适配器是在**模块求值时**就去取这个对象的 —— 桥装晚了就会拿到 undefined。
 *
 * 页面结构与桌面版 `src/renderer/document/index.tsx` 一致：
 * HashRouter + 同样的路由表 + 同样的弹窗/面板/右键菜单容器。
 */

import "./bridge";

import ReactDOM from "react-dom/client";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "react-error-boundary";
import { ToastContainer } from "react-toastify";

import "animate.css";
import "rc-slider/assets/index.css";
import "react-toastify/dist/ReactToastify.css";
// 桌面版的全局样式（变量 / 基础 / 组件 / 表格），Web 版复用同一套
import "@renderer/document/styles/index.scss";
import "./styles.scss";

import { localPluginName, toastDuration } from "@/common/constant";
import { ContextMenuComponent } from "@renderer/components/ContextMenu";
import ModalComponent from "@renderer/components/Modal";
import MVPlayerComponent from "@renderer/components/Modal/templates/MVPlayer";
import Fallback from "@renderer/document/fallback";
import MainPage from "@renderer/pages/main-page";
import trackPlayer from "@renderer/core/track-player";
import defaultSheet from "@renderer/core/music-sheet/common/default-sheet";

import App from "./app";
import bootstrap from "./bootstrap";
import { useWebBootstrap } from "./use-bootstrap";

async function start() {
    await bootstrap();
    exposeDebugEntry();
    registerServiceWorker();

    const root = document.getElementById("root");
    if (!root) {
        throw new Error("找不到 #root 挂载点");
    }

    ReactDOM.createRoot(root).render(
        <ErrorBoundary
            FallbackComponent={Fallback}
            onReset={() => {
                window.location.reload();
            }}
        >
            <Root></Root>
        </ErrorBoundary>,
    );
}

function Root() {
    return (
        <>
            <HashRouter>
                <BootstrapComponent></BootstrapComponent>
                <Routes>
                    <Route path="/" element={<App></App>}>
                        {/* 桌面版启动时直接打开「我喜欢」歌单，Web 版保持一致 */}
                        <Route
                            index
                            element={
                                <Navigate
                                    replace
                                    to={`/main/musicsheet/${encodeURIComponent(
                                        localPluginName,
                                    )}/${encodeURIComponent(defaultSheet.id)}`}
                                ></Navigate>
                            }
                        ></Route>
                        <Route path="main/*" element={<MainPage></MainPage>}></Route>
                        <Route path="*" element={<MainPage></MainPage>}></Route>
                    </Route>
                </Routes>
                <ModalComponent></ModalComponent>
                <MVPlayerComponent></MVPlayerComponent>
            </HashRouter>
            <ContextMenuComponent></ContextMenuComponent>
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
        </>
    );
}

function BootstrapComponent(): null {
    useWebBootstrap();
    return null;
}

/**
 * 注册 Service Worker。
 *
 * 作用是离线时还能打开应用壳（界面在，歌单也在本地 IndexedDB 里）。
 * Service Worker 只在安全上下文里可用（HTTPS 或 localhost），
 * 不满足就静默跳过 —— 不能因此让应用起不来。
 *
 * 注意：`start()` 里先 `await bootstrap()`，等到这里执行时
 * `window.load` **可能早就触发过了**——再挂 load 监听器就永远等不到。
 * 所以要先看 readyState。
 */
function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
        return;
    }
    const register = () => {
        navigator.serviceWorker.register("/sw.js").catch((e) => {
            console.warn("[web] Service Worker 注册失败", e);
        });
    };
    if (document.readyState === "complete") {
        register();
        return;
    }
    window.addEventListener("load", register, { once: true });
}

/**
 * 调试入口。
 *
 * 桌面版的渲染进程靠 preload 暴露能力，Web 版没有这一层，
 * 把播放器挂到 window 上，排查问题（看当前播放、强制换源）时方便些。
 */
function exposeDebugEntry() {
    (window as any).musicfree = { trackPlayer };
}

start().catch((e) => {
    console.error("[web] 启动失败", e);
    const root = document.getElementById("root");
    if (root) {
        root.textContent = `启动失败：${e?.message ?? e}`;
    }
});
