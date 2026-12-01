import { contextBridge, ipcRenderer } from "electron";
import {
    IResizeDirection,
    IWindowBounds,
} from "@/common/window-resize-util";

/** 取当前窗口边界 */
function getWindowBounds(): Promise<IWindowBounds | null> {
    return ipcRenderer.invoke("@shared/window-resize/get-bounds");
}

/** 设置窗口边界 */
function setWindowBounds(bounds: IWindowBounds) {
    ipcRenderer.send("@shared/window-resize/set-bounds", bounds);
}

/**
 * 告诉主进程「这个窗口正在被缩放」。
 *
 * 整窗拖拽也是左键，两套手势必须互斥。
 * 主进程那边靠坐标判断边缘靠不住（Win32 hook 给的是物理像素，
 * 窗口尺寸是 DIP，高 DPI 屏上两者差一个缩放系数），
 * 所以由渲染进程明确告知：缩放条一被按住，拖拽就靠边站。
 */
function setResizing(active: boolean) {
    ipcRenderer.send("@shared/window-resize/resizing", !!active);
}

const mod = {
    getWindowBounds,
    setWindowBounds,
    setResizing,
};

contextBridge.exposeInMainWorld("@shared/window-resize", mod);

export type { IResizeDirection };
