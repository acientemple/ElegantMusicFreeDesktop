/**
 * 顶栏「跳到播放列表开头/结尾」的纯逻辑。
 *
 * 单独成文件是为了让 node:test 能直接加载：
 * 零依赖，不碰 Electron 与浏览器全局。
 */

/** 要跳到队列的开头还是结尾 */
export type PlayListJumpPosition = "head" | "tail";

/**
 * 初始处于哪一头。
 *
 * 定成结尾，于是第一次点击是「跳到开头」——
 * 用户多半是想回到队列开头，而不是翻到最末尾。
 */
export const INITIAL_JUMP_POSITION: PlayListJumpPosition = "tail";

/**
 * 下一次点击该跳到哪一头。
 *
 * 开头与结尾交替：第一次跳到开头，之后在两头之间来回切。
 */
export function nextJumpPosition(
    current: PlayListJumpPosition,
): PlayListJumpPosition {
    return current === "head" ? "tail" : "head";
}

/**
 * 鼠标位移是否已经大到算「拖动窗口」而不是「点击」。
 *
 * 顶栏本来就是窗口的拖动区，但用户还想在那儿点一下触发跳转，
 * 所以自己判断：位移超过阈值就算拖动，没超过才算点击。
 */
export function isDragBeyondThreshold(
    dx: number,
    dy: number,
    threshold: number,
): boolean {
    return Math.abs(dx) >= threshold || Math.abs(dy) >= threshold;
}
