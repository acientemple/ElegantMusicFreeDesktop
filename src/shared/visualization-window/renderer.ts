/**
 * 可视化窗口的渲染进程侧 API。
 *
 * 窗口里的页面用它来：切全屏、查全屏状态、弹右键菜单、订阅全屏变化。
 */

import type {
    IContextMenuPayload,
    IMenuLabels,
} from "./type";

interface IMod {
    setFullScreen(enabled: boolean): void;
    isFullScreen(): Promise<boolean>;
    showContextMenu(payload: IContextMenuPayload): void;
    onFullScreenChange(callback: (fullScreen: boolean) => void): () => void;
}

const mod = window["@shared/visualization-window" as any] as unknown as IMod;

class VisualizationWindow {
    /** 切换全屏 */
    public setFullScreen(enabled: boolean) {
        mod.setFullScreen(enabled);
    }

    /** 当前是不是全屏 */
    public isFullScreen(): Promise<boolean> {
        return mod.isFullScreen();
    }

    /** 弹右键菜单 */
    public showContextMenu(payload: IContextMenuPayload) {
        mod.showContextMenu(payload);
    }

    /**
     * 订阅全屏状态变化。
     *
     * @returns 取消订阅的函数
     */
    public onFullScreenChange(callback: (fullScreen: boolean) => void) {
        return mod.onFullScreenChange(callback);
    }
}

export default new VisualizationWindow();
export type { IContextMenuPayload, IMenuLabels };
