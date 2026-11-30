/**
 * 顶栏「双击跳到当前歌单开头 / 结尾」的纯逻辑。
 *
 * 单独成文件是为了让 node:test 能直接加载：
 * 零依赖，不碰 Electron 与浏览器全局。
 */

/** 要跳到列表的开头还是结尾 */
export type SheetJumpPosition = "head" | "tail";

/**
 * 初始处于哪一头。
 *
 * 定成结尾，于是第一次双击是「跳到开头」——
 * 用户多半是想回到开头，而不是翻到最末尾。
 */
export const INITIAL_SHEET_JUMP_POSITION: SheetJumpPosition = "tail";

/**
 * 下一次该跳到哪一头。
 *
 * 开头与结尾交替：第一次跳到开头，之后在两头之间来回切。
 */
export function nextJumpPosition(
    current: SheetJumpPosition,
): SheetJumpPosition {
    return current === "head" ? "tail" : "head";
}

/**
 * 鼠标位移是否已经大到算「拖动窗口」而不是「点击」。
 *
 * 顶栏本来就是窗口的拖动区，但用户还想在那儿双击触发跳转，
 * 所以自己判断：位移超过阈值就算拖动，没超过才算点击。
 */
export function isDragBeyondThreshold(
    dx: number,
    dy: number,
    threshold: number,
): boolean {
    return Math.abs(dx) >= threshold || Math.abs(dy) >= threshold;
}

/** 一次点击的位置与时刻 */
export interface IClickPoint {
    /** 点击时刻（毫秒时间戳） */
    time: number;
    /** 屏幕坐标 */
    x: number;
    y: number;
}

/**
 * 两次点击算不算双击。
 *
 * 不用浏览器自带的 dblclick 事件：
 * 空白处同时承担「拖动窗口」的职责，拖完之后浏览器仍可能补一个 dblclick，
 * 自己按「时间间隔 + 位移」判定更可控。
 */
export function isDoubleClick(
    prev: IClickPoint,
    current: IClickPoint,
    interval: number,
    distance: number,
): boolean {
    if (current.time - prev.time > interval) {
        return false;
    }
    const dx = current.x - prev.x;
    const dy = current.y - prev.y;
    return Math.sqrt(dx * dx + dy * dy) <= distance;
}
