/**
 * 窗口缩放的边界计算（纯函数，渲染进程与主进程共用同一套规则）
 */

import { mainWindowMinSize } from "@/common/constant";

export type IResizeDirection =
    | "n"
    | "s"
    | "e"
    | "w"
    | "ne"
    | "nw"
    | "se"
    | "sw";

export interface IWindowBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** 最小尺寸约束 */
export interface IMinSize {
    width: number;
    height: number;
}

/**
 * 按拖动方向与鼠标位移算出新的窗口边界
 *
 * @param minSize 最小尺寸。不传就用主窗口的最小尺寸 ——
 *                可视化窗口能缩得比主窗口小得多，必须显式传。
 */
export function calculateResizeBounds(
    origin: IWindowBounds,
    direction: IResizeDirection,
    dx: number,
    dy: number,
    minSize: IMinSize = mainWindowMinSize,
): IWindowBounds {
    let { x, y, width, height } = origin;

    const moveWest = direction.includes("w");
    const moveEast = direction.includes("e");
    const moveNorth = direction.includes("n");
    const moveSouth = direction.includes("s");

    if (moveEast) {
        width = origin.width + dx;
    }
    if (moveWest) {
        width = origin.width - dx;
        x = origin.x + dx;
    }
    if (moveSouth) {
        height = origin.height + dy;
    }
    if (moveNorth) {
        height = origin.height - dy;
        y = origin.y + dy;
    }

    // 小于最小尺寸时把边拉回来
    if (width < minSize.width) {
        width = minSize.width;
        if (moveWest) {
            x = origin.x + origin.width - width;
        }
    }
    if (height < minSize.height) {
        height = minSize.height;
        if (moveNorth) {
            y = origin.y + origin.height - height;
        }
    }
    // 不要把窗口拖到屏幕外
    if (x < 0) {
        if (moveWest) {
            width += x;
        }
        x = 0;
    }
    if (y < 0) {
        if (moveNorth) {
            height += y;
        }
        y = 0;
    }

    return { x, y, width, height };
}
