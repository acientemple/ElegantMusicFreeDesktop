/**
 * 环形频谱（radialSpectrum）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 环上的柱子数 */
export const RADIAL_BAR_COUNT = 112;
/** 柱子的最小长度（像素）：没有能量的频段也留一小截，圆环才是完整的一圈 */
export const RADIAL_BAR_MIN_LENGTH = 12;
/** 低频占的角度偏置：越大低频铺得越开 */
const RADIAL_FREQUENCY_BIAS = 1.6;
/** 上升时的包络系数（越大越跟手） */
export const RADIAL_ATTACK = 0.34;
/** 回落时的包络系数（越小余晖越长） */
export const RADIAL_RELEASE = 0.08;

/**
 * 把频谱映射成环上每根柱子的强度。
 *
 * 频谱的 bin 是**对数分布**的（低频稀、高频密），
 * 直接按比例取样会让柱子挤在高频那一侧，所以用 `u^1.6` 偏置，
 * 让低频占的角度更大 —— 低频本来就是画面上最有存在感的一段。
 */
export function buildRadialBars(
    frequency: Uint8Array,
    count: number,
): Float32Array {
    const total = Math.max(0, Math.floor(count));
    const bars = new Float32Array(total);
    if (!frequency || frequency.length === 0) {
        return bars;
    }

    const bins = frequency.length;
    for (let i = 0; i < total; i++) {
        const u = total > 1 ? i / (total - 1) : 0;
        const center = Math.min(
            bins - 1,
            Math.floor(Math.pow(u, RADIAL_FREQUENCY_BIAS) * bins),
        );
        // 取左右各一个 bin 的最大值，避免采样点正好落在谷里
        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = center + offset;
            if (bin >= 0 && bin < bins && frequency[bin] > peak) {
                peak = frequency[bin];
            }
        }
        bars[i] = peak / 255;
    }
    return bars;
}

/**
 * 更新柱子的包络。
 *
 * 上升快、回落慢 —— 模拟真实频谱仪的余晖，
 * 鼓点砸下去时柱子立刻顶到顶，余音还在慢慢落。
 */
export function updateRadialEnvelope(
    current: Float32Array,
    target: Float32Array,
): void {
    const length = Math.min(current.length, target.length);
    for (let i = 0; i < length; i++) {
        const k = target[i] > current[i] ? RADIAL_ATTACK : RADIAL_RELEASE;
        current[i] += (target[i] - current[i]) * k;
    }
}

/** 第 index 根柱子的角度（弧度） */
export function radialBarAngle(
    index: number,
    count: number,
    rotation: number,
): number {
    const total = Math.max(1, Math.floor(count));
    return rotation + (index / total) * Math.PI * 2;
}

/** 柱子的长度（像素） */
export function radialBarLength(value: number, maxLength: number): number {
    return RADIAL_BAR_MIN_LENGTH + Math.max(0, Math.min(1, value)) * maxLength;
}
