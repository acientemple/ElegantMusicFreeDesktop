/**
 * 频谱球的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 一张经纬网铺在球面上，每个顶点沿法线方向被频谱推开或拉回 ——
 * 球面于是随音乐一鼓一瘪，鼓点砸下来时整个球往外涨。
 */

/** 纬线分段数（从北极到南极） */
export const SPHERE_LAT = 12;
/** 经线分段数 */
export const SPHERE_LON = 20;
/**
 * 频谱把球面推出去的幅度。
 *
 * 偏移以 0.5 为中点：频谱值高于 0.5 的方向鼓出去，低于的收回来。
 * 数值越大，音乐把球面捏得越狠。
 */
export const SPHERE_OFFSET_SCALE = 0.62;

/** 球面上的一个点 */
export interface ISpherePoint {
    x: number;
    y: number;
    z: number;
}

/**
 * 单位球面上的坐标。
 *
 * @param lon  经度序号 0..lonCount
 * @param lat  纬度序号 0..latCount
 */
export function sphereVertex(
    lon: number,
    lonCount: number,
    lat: number,
    latCount: number,
): ISpherePoint {
    const theta = (lon / Math.max(1, lonCount)) * Math.PI * 2;
    const phi = (lat / Math.max(1, latCount)) * Math.PI;
    const sinPhi = Math.sin(phi);
    return {
        x: sinPhi * Math.cos(theta),
        y: Math.cos(phi),
        z: sinPhi * Math.sin(theta),
    };
}

/**
 * 某个顶点的半径偏移（-0.31..0.31）。
 *
 * 经度对应频谱位置：某个方向上的频率有多响，那里的球面就鼓出去多少。
 *
 * @param profile 频谱剖面（0..1，对数频率上等距）
 * @param lon 经度序号
 * @param lonCount 经线总数
 */
export function sphereRadiusOffset(
    profile: Float32Array,
    lon: number,
    lonCount: number,
): number {
    const length = profile?.length ?? 0;
    if (length === 0) {
        return 0;
    }
    const t = lon / Math.max(1, lonCount);
    const wrapped = ((t % 1) + 1) % 1;
    const source = Math.min(length - 1, Math.floor(wrapped * length));
    let peak = 0;
    for (let offset = -1; offset <= 1; offset++) {
        const bin = source + offset;
        if (bin >= 0 && bin < length && profile[bin] > peak) {
            peak = profile[bin];
        }
    }
    return (peak - 0.5) * SPHERE_OFFSET_SCALE;
}

/**
 * 透视投影。
 *
 * @param z 深度（越大越远）
 * @param focal 焦距，越大越接近正交投影
 */
export function sphereProject(
    x: number,
    y: number,
    z: number,
    radius: number,
    centerX: number,
    centerY: number,
    focal: number,
): { sx: number; sy: number; depth: number } {
    const scale = (radius * focal) / (focal + z);
    return {
        sx: centerX + x * scale,
        sy: centerY + y * scale,
        // 深度归一化到 0（远）..1（近）
        depth: 1 - (z + 1) / 2,
    };
}
