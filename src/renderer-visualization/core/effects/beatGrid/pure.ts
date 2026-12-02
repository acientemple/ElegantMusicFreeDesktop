/**
 * 律动方格的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 网格的每一格对应频谱上的一段：该段有多响，格子就多大、多亮。
 * 于是整面墙的起伏就是频谱的形状，节拍一到所有格子一起胀一下。
 */

/** 网格列数 */
export const GRID_COLUMNS = 18;
/** 网格行数 */
export const GRID_ROWS = 10;

/**
 * 某个格子对应的频段能量。
 *
 * @param profile   频谱剖面（0..1）
 * @param cellIndex 格子的序号（按行优先）
 * @param cellCount 格子总数
 */
export function gridCellEnergy(
    profile: Float32Array,
    cellIndex: number,
    cellCount: number,
): number {
    const length = profile?.length ?? 0;
    if (length === 0 || cellCount <= 0) {
        return 0;
    }
    const from = Math.floor((cellIndex / cellCount) * length);
    const to = Math.max(
        from + 1,
        Math.floor(((cellIndex + 1) / cellCount) * length),
    );
    let peak = 0;
    for (let i = from; i < to && i < length; i++) {
        if (profile[i] > peak) {
            peak = profile[i];
        }
    }
    return peak;
}

/**
 * 格子的缩放比例。
 *
 * 能量越大格子越大（会「胀」），节拍时整体再胀一点。
 */
export function gridCellScale(
    energy: number,
    beat: number,
): number {
    const e = Math.max(0, Math.min(1, energy));
    const b = Math.max(0, Math.min(1, beat));
    return 0.35 + e * 0.65 + b * 0.18;
}

/**
 * 格子的亮度。
 *
 * 与缩放分开算：亮度和大小可以不同步，
 * 亮到发白而尺寸不大，就是「闪」；尺寸大而暗，就是「沉」。
 */
export function gridCellAlpha(
    energy: number,
    beat: number,
    hot: number,
): number {
    const e = Math.max(0, Math.min(1, energy));
    const b = Math.max(0, Math.min(1, beat));
    const h = Math.max(0, Math.min(1, hot));
    return Math.min(1, 0.08 + e * 0.6 + b * 0.25 + h * 0.3);
}

/**
 * 「热区」强度：某个频率附近的能量集中度。
 *
 * 用来让「正在响的那一段」格外显眼 —— 画面上会有一个明确的焦点跟着旋律走。
 */
export function gridHotspot(
    profile: Float32Array,
    cellIndex: number,
    cellCount: number,
): number {
    const length = profile?.length ?? 0;
    if (length === 0 || cellCount <= 0) {
        return 0;
    }
    const from = Math.floor((cellIndex / cellCount) * length);
    const to = Math.max(from + 1, Math.floor(((cellIndex + 1) / cellCount) * length));
    let peak = 0;
    for (let i = from; i < to && i < length; i++) {
        if (profile[i] > peak) {
            peak = profile[i];
        }
    }
    // 峰值所在的 bin 越靠前（低频），热区越强 —— 焦点落在低频更像「重心」
    const center = (from + to) / 2 / Math.max(1, length - 1);
    return peak * (1 - center * 0.55);
}
