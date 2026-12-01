/**
 * 可视化窗口的共享类型。
 *
 * 右键菜单的文案由渲染进程组装好再发给主进程 ——
 * 主进程没有 i18n，标签得从有 i18n 的地方来。
 */

/** 菜单里的一个效果选项 */
export interface IEffectMenuItem {
    /** 效果 id，"random" 表示随机轮换 */
    id: string;
    /** 已本地化的显示名 */
    label: string;
}

/** 菜单里的一个尺寸档位 */
export interface ISizeMenuItem {
    /** 档位标识 */
    key: string;
    /** 已本地化的显示名 */
    label: string;
    width: number;
    height: number;
}

/** 菜单顶部的几个固定项的文案 */
export interface IMenuLabels {
    /** 「效果」 */
    effect: string;
    /** 「窗口大小」 */
    size: string;
    /** 「全屏」 */
    fullScreen: string;
    /** 「退出全屏」 */
    exitFullScreen: string;
    /** 「关闭可视化窗口」 */
    close: string;
}

/**
 * 显示器在虚拟桌面里的矩形（DIP）。
 *
 * **由渲染进程上报**：只有渲染进程知道 `window.screen.availLeft/availTop`，
 * 而它和主进程的 `win.getBounds()` 是同一套坐标系（DIP），可以直接拿来算全屏矩形。
 *
 * 不用主进程的 `screen.getDisplayMatching()`：多显示器 + 不同缩放系数的机器上，
 * 它算出来的矩形会落到别的显示器上（全屏时窗口只铺满屏幕的一小块）。
 */
export interface IDisplayRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** 切全屏的载荷 */
export interface ISetFullScreenPayload {
    /** 要进全屏还是退全屏 */
    enabled: boolean;
    /** 当前所在显示器的矩形（渲染进程上报） */
    display?: IDisplayRect;
}

/** 右键菜单的载荷 */
export interface IContextMenuPayload {
    /** 右键点击的屏幕坐标（备用） */
    x: number;
    y: number;
    /** 效果列表，第一项通常是「随机轮换」 */
    effects: IEffectMenuItem[];
    /** 当前生效的效果 id */
    current: string;
    /** 尺寸档位 */
    sizes: ISizeMenuItem[];
    /** 当前是否全屏 */
    fullScreen: boolean;
    /** 固定项文案 */
    labels: IMenuLabels;
    /**
     * 当前所在显示器的矩形（渲染进程上报）。
     *
     * 菜单里的「全屏」要铺满哪块屏，全靠这个 ——
     * 主进程自己算的显示器在多显示器 + 不同缩放系数的机器上会算错。
     */
    display?: IDisplayRect;
}
