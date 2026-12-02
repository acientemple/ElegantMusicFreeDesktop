/**
 * 轨道环带的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 几圈同心轨道，每圈上排着一串节点：
 * - **转速由 BPM 决定** —— 这是全项目少数用到 `frame.bpm` 的效果，
 *   音乐有多少拍，环就转多少圈，肉眼能对上节奏。
 * - **节点沿轨道的偏移由频谱决定** —— 某个方向上的频率有多响，
 *   那里的节点就往外拱出去，于是轨道被音乐捏出起伏。
 */

/** 轨道圈数 */
export const ORBIT_RING_COUNT = 4;
/** 每圈的节点数 */
export const ORBIT_NODES = 56;

/**
 * 每秒旋转多少弧度。
 *
 * 每一拍转半圈：BPM 120 时正好 1 圈/秒。
 * 没有估出 BPM（0）时退化成固定的慢速，不让画面停住。
 */
export function orbitRotationPerSecond(bpm: number): number {
    if (!Number.isFinite(bpm) || bpm <= 0) {
        return Math.PI / 4;
    }
    const clamped = Math.max(40, Math.min(220, bpm));
    return (clamped / 60) * Math.PI;
}

/**
 * 第 index 圈轨道的半径。
 */
export function orbitRingRadius(
    index: number,
    count: number,
    base: number,
): number {
    if (count <= 0) {
        return 0;
    }
    // 内圈小、外圈大
    const t = count > 1 ? index / (count - 1) : 0;
    return base * (0.28 + t * 0.72);
}

/**
 * 节点沿轨道方向的偏移比例（0..1）。
 *
 * 角度对应频谱位置：某个方向的频率有多响，节点就往外拱多少。
 */
export function orbitNodeOffset(
    profile: Float32Array,
    angle: number,
    nodes: number,
): number {
    const length = profile?.length ?? 0;
    if (length === 0) {
        return 0;
    }
    const t = angle / (Math.PI * 2);
    const wrapped = ((t % 1) + 1) % 1;
    const source = Math.min(length - 1, Math.floor(wrapped * length));
    let peak = 0;
    for (let offset = -1; offset <= 1; offset++) {
        const bin = source + offset;
        if (bin >= 0 && bin < length && profile[bin] > peak) {
            peak = profile[bin];
        }
    }
    return peak;
}

/**
 * 节点的亮度。
 *
 * 与偏移用同一份频谱，于是「鼓出来的地方」也是「最亮的地方」。
 */
export function orbitNodeBrightness(
    profile: Float32Array,
    angle: number,
    nodes: number,
): number {
    return orbitNodeOffset(profile, angle, nodes);
}

/**
 * 圈数随能量增加。
 */
export function orbitRingCount(energy: number): number {
    const clamped = Math.max(0, Math.min(1, energy));
    // 最少 2 圈，最多 ORBIT_RING_COUNT 圈
    const span = Math.max(0, ORBIT_RING_COUNT - 2);
    return 2 + Math.floor(clamped * span);
}
