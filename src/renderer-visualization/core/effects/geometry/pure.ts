/**
 * 几何多边形的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 这个效果早先的形态是**固定的**（永远是 5 / 7 / 9 边），
 * 音乐只影响它转多快、涨多大 —— 于是换首曲子画面还是那三个多边形，
 * 只是转速变了。现在改成：**边数与每个顶点的半径都由频谱决定**，
 * 形状本身跟着音乐走。
 */

/** 边数下限 */
export const GEOMETRY_MIN_SIDES = 3;
/** 边数上限 */
export const GEOMETRY_MAX_SIDES = 12;

/**
 * 由中频能量决定多边形的边数。
 *
 * 中频是旋律所在的那一段：中频一上来，边数就变多（形状更复杂）；
 * 安静时退回三角形，画面安静下来。
 */
export function polygonSidesFromEnergy(midEnergy: number): number {
    const clamped = Math.max(0, Math.min(1, midEnergy));
    const span = GEOMETRY_MAX_SIDES - GEOMETRY_MIN_SIDES;
    return GEOMETRY_MIN_SIDES + Math.floor(clamped * span);
}

/**
 * 把频谱剖面映射成多边形各顶点的半径。
 *
 * 每个顶点对应频谱上的一段（用对数偏置让低频占更多顶点），
 * 于是低频强的音把多边形的一侧撑开、高频的音把另一侧顶出细角——
 * 形状就是频谱本身的样子。
 *
 * @param profile   频谱剖面（0..1）
 * @param sides     顶点数
 * @param baseRadius 基础半径（像素）
 * @param pulse     节拍包络 0..1，节拍时整体撑开一点
 * @param out       可选的输出缓冲
 */
export function buildPolygonRadii(
    profile: Float32Array,
    sides: number,
    baseRadius: number,
    pulse = 0,
    out?: Float32Array,
): Float32Array {
    const radii = out ?? new Float32Array(Math.max(0, sides));
    if (sides <= 0) {
        return radii;
    }
    const count = profile?.length ?? 0;
    for (let i = 0; i < sides; i++) {
        let value = 0;
        if (count > 0) {
            // 对数偏置：低频占更多顶点，和频谱显示的惯例一致
            const u = Math.pow(i / Math.max(1, sides - 1), 1.6);
            const center = Math.min(count - 1, Math.floor(u * count));
            // 取邻域最大值，避免采样点正好落在谷里
            let peak = 0;
            for (let offset = -1; offset <= 1; offset++) {
                const bin = center + offset;
                if (bin >= 0 && bin < count && profile[bin] > peak) {
                    peak = profile[bin];
                }
            }
            value = peak;
        }
        // 半径 = 基础半径 × (0.35 + 能量)，保证形状可辨
        radii[i] = baseRadius * (0.35 + value * 0.95) * (1 + pulse * 0.22);
    }
    return radii;
}

/**
 * 第 i 个顶点的角度。
 *
 * 顶点之间是**均匀分布**的（正多边形骨架），但每个顶点的半径不同，
 * 于是整体看起来像一朵被频谱拉扯过的花。
 */
export function polygonVertexAngle(
    index: number,
    sides: number,
    rotation: number,
): number {
    if (sides <= 0) {
        return 0;
    }
    return rotation + (index / sides) * Math.PI * 2;
}

/** 归一化到 0..1 */
export function normalizeEnergy(value: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }
    return Math.max(0, Math.min(1, value));
}
