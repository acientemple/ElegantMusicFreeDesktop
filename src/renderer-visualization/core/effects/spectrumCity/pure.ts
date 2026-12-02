/**
 * 频谱都市的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 频谱被切成若干段，每段盖一栋楼：楼高 = 该频段的能量，
 * 窗格亮度 = 该频段的能量 + 节拍。
 * 于是低频区是摩天楼群、高频区是矮房子，天际线就是频谱的形状。
 */

/** 楼的数量 */
export const CITY_BUILDINGS = 48;
/** 每层楼的窗格数 */
export const CITY_WINDOWS_PER_FLOOR = 4;
/** 每层楼的高度（像素基准） */
export const CITY_FLOOR_HEIGHT = 9;

/**
 * 由频谱算出每栋楼的高度比例（0..1）。
 *
 * @param profile 频谱剖面（0..1）
 * @param count   楼的数量
 */
export function buildingHeights(
    profile: Float32Array,
    count = CITY_BUILDINGS,
    out?: Float32Array,
): Float32Array {
    // 缓冲长度对不上就换新的 —— 调用方应当接收返回值
    const heights =
        out && out.length === count ? out : new Float32Array(Math.max(0, count));
    const length = profile?.length ?? 0;
    if (length === 0) {
        return heights;
    }
    for (let i = 0; i < count; i++) {
        const from = Math.floor((i / count) * length);
        const to = Math.max(
            from + 1,
            Math.floor(((i + 1) / count) * length),
        );
        // 取该段的峰值：楼高反映的是这一段最响的地方
        let peak = 0;
        for (let j = from; j < to && j < length; j++) {
            if (profile[j] > peak) {
                peak = profile[j];
            }
        }
        heights[i] = peak;
    }
    return heights;
}

/** 单栋楼的宽度（像素） */
export function buildingWidth(
    totalWidth: number,
    count = CITY_BUILDINGS,
): number {
    if (count <= 0) {
        return 0;
    }
    return totalWidth / count;
}

/**
 * 窗格的亮度。
 *
 * @param energy 该频段能量 0..1
 * @param beat   节拍包络 0..1
 * @param phase  窗格在楼里的相位（用来让窗户不是同时亮）
 */
export function windowBrightness(
    energy: number,
    beat: number,
    phase: number,
): number {
    const e = Math.max(0, Math.min(1, energy));
    const b = Math.max(0, Math.min(1, beat));
    const p = Math.max(0, Math.min(1, phase));
    // 基础亮度跟着能量走，节拍时整栋楼一起闪一下
    const flash = b * (0.35 + 0.65 * p);
    return Math.min(1, e * 0.75 + flash * 0.55);
}

/**
 * 楼顶天线的长度（比例）。
 *
 * 楼越高天线越明显 —— 让天际线不至于是一排齐刷刷的方块。
 */
export function antennaLength(energy: number, maxLength: number): number {
    const e = Math.max(0, Math.min(1, energy));
    return maxLength * (0.2 + e * 0.8);
}
