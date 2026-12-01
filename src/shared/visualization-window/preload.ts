/**
 * 可视化窗口的 preload 桥。
 *
 * 只暴露可视化窗口自己需要的三件事：全屏开关、全屏状态、
 * 右键菜单。菜单内容由渲染进程组装（它有 i18n）。
 */

import { contextBridge, ipcRenderer } from "electron";
import type {
    IContextMenuPayload,
    IDisplayRect,
    ISetFullScreenPayload,
} from "./type";

/**
 * 取当前所在显示器在虚拟桌面里的矩形。
 *
 * `screen.availLeft/availTop` 是 Chromium 的非标准属性（标准里只有
 * `availWidth/availHeight`），它给出显示器左上角在虚拟桌面里的位置。
 * 这里拿到的值和主进程的 `win.getBounds()` 是同一套坐标系（DIP），
 * 所以主进程能直接拿它当全屏矩形用。
 */
function currentDisplayRect(): IDisplayRect {
    const screen = window.screen;
    // 非标准属性，类型里没有，单独取一下
    const left = (screen as Screen & { availLeft?: number }).availLeft ?? 0;
    const top = (screen as Screen & { availTop?: number }).availTop ?? 0;
    return {
        x: left,
        y: top,
        // 用整块显示器的尺寸（不是可用区）：全屏就该把任务栏那一截也盖住
        width: screen.width,
        height: screen.height,
    };
}

/** 切换全屏 */
function setFullScreen(enabled: boolean) {
    const payload: ISetFullScreenPayload = {
        enabled,
        display: currentDisplayRect(),
    };
    ipcRenderer.send(
        "@shared/visualization-window/set-full-screen",
        payload,
    );
}

/** 当前是不是全屏 */
function isFullScreen(): Promise<boolean> {
    return ipcRenderer.invoke("@shared/visualization-window/is-full-screen");
}

/** 弹右键菜单 */
function showContextMenu(payload: IContextMenuPayload) {
    ipcRenderer.send("@shared/visualization-window/show-context-menu", {
        ...payload,
        // 菜单里的「全屏」要铺满当前这块屏，显示器矩形只有渲染进程知道
        display: payload.display ?? currentDisplayRect(),
    });
}

/**
 * 订阅全屏状态变化。
 *
 * @returns 取消订阅的函数
 */
function onFullScreenChange(callback: (fullScreen: boolean) => void) {
    const listener = (_evt: unknown, fullScreen: boolean) => {
        callback(fullScreen);
    };
    ipcRenderer.on(
        "@shared/visualization-window/full-screen-changed",
        listener,
    );
    return () => {
        ipcRenderer.off(
            "@shared/visualization-window/full-screen-changed",
            listener,
        );
    };
}

const mod = {
    setFullScreen,
    isFullScreen,
    showContextMenu,
    onFullScreenChange,
};

contextBridge.exposeInMainWorld("@shared/visualization-window", mod);
