/**
 * 电池液面的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 早先这个效果的液面是一根**平直的柱子**，抖动位置还用了 `Math.random()` ——
 * 于是每次刷新画面抖的方向都不一样，像在按自己的节奏晃。
 * 现在改成：
 *
 * - **液面轮廓由频谱决定**：频谱被采样成一条起伏的波形，液面跟着音乐晃；
 * - **抖动改为确定性正弦**：方向与相位由时间与节拍决定，抖得规律、不闪烁。
 */

/** 液面采样点数量 */
export const BATTERY_SURFACE_SAMPLES = 24;
/** 液面起伏的最大幅度（相对内高） */
export const BATTERY_SURFACE_AMPLITUDE = 0.12;

/**
 * 由频谱生成液面轮廓。
 *
 * @param profile    频谱剖面（0..1）
 * @param samples    采样点数量
 * @param amplitude  起伏幅度（0 = 液面全平）
 * @param out        可选输出缓冲
 * @returns 每个采样点的相对高度（-1..1，正数表示高于基准）
 */
export function batterySurface(
    profile: Float32Array,
    samples = BATTERY_SURFACE_SAMPLES,
    amplitude = BATTERY_SURFACE_AMPLITUDE,
    out?: Float32Array,
): Float32Array {
    const surface = out ?? new Float32Array(Math.max(0, samples));
    if (samples <= 0) {
        return surface;
    }
    const count = profile?.length ?? 0;
    for (let i = 0; i < samples; i++) {
        if (count === 0) {
            surface[i] = 0;
            continue;
        }
        const u = samples > 1 ? i / (samples - 1) : 0;
        const center = Math.min(count - 1, Math.floor(u * count));
        // 取邻域最大值：液面要的是「这一段最高有多高」
        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = center + offset;
            if (bin >= 0 && bin < count && profile[bin] > peak) {
                peak = profile[bin];
            }
        }
        // 液面围绕基准上下起伏：以基准为中心，正负对称更像液体的晃动。
        // 用 0.5 做中心，保证 |surface| 严格不超过 amplitude。
        surface[i] = Math.max(
            -amplitude,
            Math.min(amplitude, (peak - 0.5) * 2 * amplitude),
        );
    }
    return surface;
}

/**
 * 确定性抖动。
 *
 * 用两条不同频率的正弦合成：既有机身被敲的颤动感，
 * 又不会像随机数那样每帧乱跳（随机抖动的观感是「画面在闪」而不是「在晃」）。
 *
 * @param beat 节拍包络 0..1
 * @param time 累计时间（秒）
 */
export function batteryJitter(
    beat: number,
    time: number,
): { dx: number; dy: number } {
    const strength = Math.max(0, Math.min(1, beat));
    const dx =
        (Math.sin(time * 47.3) * 0.6 + Math.sin(time * 23.1) * 0.4) *
        strength *
        4;
    const dy =
        (Math.cos(time * 39.7) * 0.6 + Math.cos(time * 19.3) * 0.4) *
        strength *
        4;
    return { dx, dy };
}
