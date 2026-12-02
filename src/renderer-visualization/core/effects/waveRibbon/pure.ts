/**
 * 声波绸带（waveRibbon）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 一条绸带的采样点数 */
export const RIBBON_SEGMENTS = 200;
/** 画面上的绸带条数 */
export const RIBBON_COUNT = 5;

/** 一条绸带的形状 */
export interface IRibbonPath {
    /** 上缘 y */
    top: Float32Array;
    /** 下缘 y */
    bottom: Float32Array;
    /** 采样点数 */
    count: number;
}

/**
 * 把时域波形采样成 -1..1 的曲线。
 *
 * 波形数据以 128 为静音中心，所以要先减去 128 再归一化。
 *
 * @param phaseOffset 相位偏移（0..1）：不同的绸带取波形的不同位置，
 *                    于是它们错开摆动而不是叠在一起
 */
export function sampleWaveform(
    waveform: Uint8Array,
    count: number,
    phaseOffset: number = 0,
): Float32Array {
    const total = Math.max(0, Math.floor(count));
    const samples = new Float32Array(total);
    if (!waveform || waveform.length === 0) {
        return samples;
    }

    const bins = waveform.length;
    const offset = ((phaseOffset % 1) + 1) % 1;
    for (let i = 0; i < total; i++) {
        // 用 i/total 而不是 i/(total-1)：后者会让最后一个采样点落到
        // 波形缓冲的末尾之外，回绕到开头，绸带右端会莫名跳一下。
        const u = total > 0 ? i / total : 0;
        const index =
            (Math.floor((u + offset) * bins) % bins + bins) % bins;
        samples[i] = (waveform[index] - 128) / 128;
    }
    return samples;
}

/**
 * 由采样点算出绸带的上下缘。
 *
 * 绸带不是一条线，而是**有厚度的一条带**：
 * 上缘和下缘各自跟着波形走，两条缘之间填色，就是绸缎。
 */
export function buildRibbonPath(
    samples: Float32Array,
    baseline: number,
    amplitude: number,
    thickness: number,
): IRibbonPath {
    const count = samples ? samples.length : 0;
    const top = new Float32Array(count);
    const bottom = new Float32Array(count);
    const half = Math.max(0.1, thickness) / 2;

    for (let i = 0; i < count; i++) {
        const center = baseline - samples[i] * amplitude;
        top[i] = center - half;
        bottom[i] = center + half;
    }
    return { top, bottom, count };
}

/** 关于基线做镜像：倒影用 */
export function mirrorY(y: number, baseline: number): number {
    return baseline * 2 - y;
}
