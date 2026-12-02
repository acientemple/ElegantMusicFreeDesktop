/**
 * 李萨如图形的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 李萨如图形取两个正弦的组合：x = A·sin(at + δ)，y = A·sin(bt)。
 * 这里不用正弦，而是直接用**真实的时域波形**：
 *
 * - x 轴 = 波形的前半段
 * - y 轴 = 波形延迟 `delay` 点后的后半段
 *
 * 于是图形画的是「这段声音自己跟自己差多少拍」——
 * 单音时是斜线，复调时是复杂的环，节奏断裂时图形会撕开。
 * 延迟量由音乐决定（谱流量越大说明音在变，延迟就跟着漂移）。
 */

/** 最小延迟（采样点） */
export const LISSAJOUS_MIN_DELAY = 1;
/** 最大延迟（采样点） */
export const LISSAJOUS_MAX_DELAY = 96;

/**
 * 由谱流量决定延迟量。
 *
 * 音乐越是「在动」（谱流量大），延迟就拉得越开，
 * 图形越复杂；安静平稳时延迟收紧，图形回到简单的形状。
 */
export function lissajousDelay(flux: number, sampleCount: number): number {
    const clamped = Math.max(0, Math.min(1, flux));
    const maxDelay = Math.max(
        LISSAJOUS_MIN_DELAY,
        Math.min(LISSAJOUS_MAX_DELAY, Math.floor(sampleCount / 4)),
    );
    return (
        LISSAJOUS_MIN_DELAY +
        Math.floor(clamped * (maxDelay - LISSAJOUS_MIN_DELAY))
    );
}

/**
 * 生成李萨如采样点。
 *
 * @param waveform  时域波形（0..255，128 为中心）
 * @param delay     延迟点数
 * @param count     采样点数
 * @param amplitude 幅度系数（相对画布半宽）
 * @param out       输出缓冲，每点两个数（x, y），已归一化到 -1..1
 */
export function buildLissajousPoints(
    waveform: Uint8Array,
    delay: number,
    count: number,
    amplitude: number,
    out: Float32Array,
): number {
    const total = Math.min(count, Math.floor(out.length / 2));
    const length = waveform?.length ?? 0;
    if (total < 2 || length === 0) {
        return 0;
    }
    const shift = Math.max(0, Math.min(length - 1, Math.floor(delay)));
    for (let i = 0; i < total; i++) {
        // x 取前段，y 取延迟后的段
        const xIndex = Math.floor((i / total) * length);
        const yIndex = Math.floor((i / total) * length) + shift;
        if (xIndex >= length) {
            break;
        }
        const wrappedY = yIndex >= length ? yIndex - length : yIndex;
        const x = ((waveform[xIndex] - 128) / 128) * amplitude;
        const y = ((waveform[wrappedY] - 128) / 128) * amplitude;
        out[i * 2] = Math.max(-1, Math.min(1, x));
        out[i * 2 + 1] = Math.max(-1, Math.min(1, y));
    }
    return total;
}
