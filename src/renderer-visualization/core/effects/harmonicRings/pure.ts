/**
 * 谐波环带的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 一条乐音的频谱不是一根线，而是一串整数倍的峰（基频 + 2 次 + 3 次…）。
 * 这个效果把那串峰画成一圈圈同心环：
 * 环的**数量**对应谐波的个数，环的**亮度**对应那一阶谐波有多强。
 * 于是音色厚不厚、声音亮不亮，一眼就能看出来。
 */

/** 最多画多少圈 */
export const HARMONIC_MAX_RINGS = 8;

/**
 * 由基频推出各次谐波的频率。
 *
 * @param pitch 基频（Hz）；<= 0 表示没有音高
 * @param count 要几圈
 */
export function harmonicRingFrequencies(
    pitch: number,
    count: number,
): number[] {
    const result: number[] = [];
    if (pitch <= 0 || count <= 0) {
        return result;
    }
    for (let i = 0; i < count; i++) {
        result.push(pitch * (i + 1));
    }
    return result;
}

/**
 * 圈数。
 *
 * 有音高时按谐波占比给：音色越「厚」（谐波列越整齐）圈数越多；
 * 没有音高时退回 3 圈（低/中/高三段），至少还能看出频谱的分布。
 */
export function harmonicRingCount(
    harmonicRatio: number,
    hasPitch: boolean,
): number {
    if (!hasPitch) {
        return 3;
    }
    const ratio = Math.max(0, Math.min(1, harmonicRatio));
    return Math.max(3, Math.min(HARMONIC_MAX_RINGS, 2 + Math.round(ratio * 6)));
}

/**
 * 某一阶谐波对应的环半径比例（0..1）。
 *
 * 高次谐波画在更外面：中心是基频，越往外音越高，
 * 于是「一个音里包含哪些频率」被摊成了同心圆的层数。
 */
export function harmonicRingRadiusRatio(index: number, count: number): number {
    if (count <= 1) {
        return 0;
    }
    return index / (count - 1);
}

/**
 * 某一阶谐波的环亮度。
 *
 * @param energy       该谐波位置上的频谱能量 0..1
 * @param harmonicRatio 整体谐波占比 0..1
 */
export function harmonicRingAlpha(
    energy: number,
    harmonicRatio: number,
): number {
    const e = Math.max(0, Math.min(1, energy));
    const ratio = Math.max(0, Math.min(1, harmonicRatio));
    // 能量决定亮度，谐波占比决定整体的「厚度」
    return Math.min(1, e * (0.45 + ratio * 0.75));
}
