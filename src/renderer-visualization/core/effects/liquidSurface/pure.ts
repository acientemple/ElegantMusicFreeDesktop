/**
 * 液态波面的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 一张横向铺开的液面：横向是频率（近处低频、远处高频），
 * 纵深是「离观众多远」。顶点高度由频谱决定，
 * 于是低频区的浪在眼前起伏、高频区的浪挤在地平线上。
 */

/** 纵深方向的格数 */
export const SURFACE_ROWS = 16;
/** 横向的格数 */
export const SURFACE_COLUMNS = 28;

/**
 * 某个顶点的高度（0..1）。
 *
 * @param profile 频谱剖面（0..1）
 * @param column  横向位置序号
 * @param columns 横向格数
 * @param depth   纵深位置 0（最近）..1（最远）
 */
export function surfaceHeight(
    profile: Float32Array,
    column: number,
    columns: number,
    depth: number,
): number {
    const length = profile?.length ?? 0;
    if (length === 0) {
        return 0;
    }
    const u = columns > 1 ? column / (columns - 1) : 0;
    // 近处看低频、远处看高频：横向从左到右 = 频率从低到高
    const source = Math.min(length - 1, Math.floor(u * length));
    let peak = 0;
    for (let offset = -1; offset <= 1; offset++) {
        const bin = source + offset;
        if (bin >= 0 && bin < length && profile[bin] > peak) {
            peak = profile[bin];
        }
    }
    // 远处的浪被压扁（透视），近处的浪张开
    const perspective = 1 - depth * 0.72;
    return peak * perspective;
}

/**
 * 顶点的屏幕坐标。
 *
 * 用一个简单的透视：远处的行往地平线收拢，横向张角也变小。
 *
 * @param column  横向位置序号
 * @param columns 横向格数
 * @param row     纵深行号（0 最近）
 * @param rows    纵深行数
 */
export function surfaceProject(
    column: number,
    columns: number,
    row: number,
    rows: number,
    width: number,
    height: number,
): { x: number; y: number } {
    const depth = rows > 1 ? row / (rows - 1) : 0;
    // 地平线在画面上方三分之一处
    const horizon = height * 0.3;
    const bottom = height * 0.95;
    // 远处往地平线靠
    const baseY = bottom + (horizon - bottom) * Math.pow(depth, 0.8);
    // 横向张角：远处窄、近处宽
    const spread = 0.35 + (1 - depth) * 0.85;
    const u = columns > 1 ? column / (columns - 1) : 0;
    const x = width / 2 + (u - 0.5) * width * spread;
    return { x, y: baseY };
}

/**
 * 顶点高度换算成屏幕上的 y 偏移（向上为正）。
 */
export function surfaceLift(
    height: number,
    depth: number,
    heightRange: number,
): number {
    const perspective = 1 - depth * 0.6;
    return height * heightRange * perspective;
}
