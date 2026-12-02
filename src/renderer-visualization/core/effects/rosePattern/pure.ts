/**
 * 声纹玫瑰的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 想法：把频谱剖面**绕成一个圈**。
 * 极坐标下，角度对应频谱的位置（低频在一侧、高频在另一侧），
 * 半径对应该频段的能量 —— 于是画出来的是一朵花瓣形状**就是频谱本身**的花。
 * 旋律变了个音，花瓣就长成那个音的样子。
 */

/** 最小圈数 */
export const ROSE_MIN_RINGS = 2;
/** 最大圈数 */
export const ROSE_MAX_RINGS = 6;
/** 一圈采样的点数 */
export const ROSE_SAMPLES = 256;

/**
 * 圈数：由整体能量决定 —— 音乐越满，花瓣越密。
 */
export function roseRingCount(energy: number): number {
    const clamped = Math.max(0, Math.min(1, energy));
    const span = ROSE_MAX_RINGS - ROSE_MIN_RINGS;
    return ROSE_MIN_RINGS + Math.floor(clamped * span);
}

/**
 * 某个角度上的半径。
 *
 * @param profile  频谱剖面（0..1）
 * @param angle    角度（弧度）
 * @param offset   圈与圈之间的相位错开量（弧度）
 * @param samples  一圈的采样点数
 * @param base     基础半径
 * @param gain     频谱能量对半径的影响（0 = 形状不随音乐变）
 */
export function roseRadius(
    profile: Float32Array,
    angle: number,
    offset: number,
    samples: number,
    base: number,
    gain = 0.75,
): number {
    const count = profile?.length ?? 0;
    if (count === 0) {
        return base * 0.5;
    }
    // 角度 → 频谱位置（绕一圈 = 走完整个频谱）
    const t = (angle + offset) / (Math.PI * 2);
    const wrapped = ((t % 1) + 1) % 1;
    const source = Math.floor(wrapped * count);
    // 取邻域最大值，避免采样点正好落在谷里
    let peak = 0;
    for (let o = -1; o <= 1; o++) {
        const bin = source + o;
        if (bin >= 0 && bin < count && profile[bin] > peak) {
            peak = profile[bin];
        }
    }
    // 保留一点底径：即使这一段完全没声音，花瓣也不会缩成一个点
    return base * (0.25 + peak * gain);
}

/**
 * 生成一圈的采样点。
 *
 * @param out 扁平数组，每点两个数（x, y）
 */
export function buildRoseRing(
    profile: Float32Array,
    offset: number,
    rotation: number,
    base: number,
    gain: number,
    out: Float32Array,
): number {
    const total = out.length / 2;
    if (total < 2) {
        return 0;
    }
    for (let i = 0; i < total; i++) {
        const angle = rotation + (i / total) * Math.PI * 2;
        const radius = roseRadius(
            profile,
            angle,
            offset,
            total,
            base,
            gain,
        );
        out[i * 2] = Math.cos(angle) * radius;
        out[i * 2 + 1] = Math.sin(angle) * radius;
    }
    return total;
}
