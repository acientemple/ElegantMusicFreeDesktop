/**
 * 可视化效果共用的纯逻辑。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 * 放在 shared/ 下是因为「频谱采样」这种活儿好几个效果都要用，
 * 复制一份只会让两边的曲线对不上。
 */

/** 把数值夹在区间内 */
export function clamp(value: number, min: number, max: number): number {
    if (value < min) {
        return min;
    }
    if (value > max) {
        return max;
    }
    return value;
}

/** 低频在横向占的比重（>1 表示低频更宽） */
const SPECTRUM_BIAS = 1.6;

/**
 * 把频谱采样成「每列一个能量值」。
 *
 * - `frequency` 是 256 个**对数分布**的 bin（低频稀、高频密），
 *   所以横向位置用 `u^1.6` 偏置，让低频占更多宽度。
 * - 每个位置取左右各一个 bin 的最大值，避免采样点正好落在谷里。
 */
export function sampleSpectrumProfile(
    frequency: Uint8Array,
    cols: number,
    out?: Float32Array,
): Float32Array {
    const profile = out ?? new Float32Array(Math.max(0, cols));
    if (cols <= 0 || !frequency || frequency.length === 0) {
        return profile;
    }

    const binCount = frequency.length;
    for (let col = 0; col < cols; col++) {
        const u = cols > 1 ? col / (cols - 1) : 0;
        const center = Math.min(
            binCount - 1,
            Math.floor(Math.pow(u, SPECTRUM_BIAS) * binCount),
        );

        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = center + offset;
            if (bin >= 0 && bin < binCount) {
                const value = frequency[bin];
                if (value > peak) {
                    peak = value;
                }
            }
        }
        profile[col] = peak / 255;
    }
    return profile;
}
