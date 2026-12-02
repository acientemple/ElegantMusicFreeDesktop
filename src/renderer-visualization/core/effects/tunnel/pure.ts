/**
 * 穿梭隧道（tunnel）的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 隧道里的一圈环 */
export interface ITunnelRing {
    /** 离摄像机的距离（世界单位，越小越近） */
    z: number;
    /** 推进速度（世界单位/秒） */
    speed: number;
    /** 色相偏移（度） */
    hueShift: number;
}

/** 隧道状态 */
export interface ITunnelState {
    rings: ITunnelRing[];
    /** 累计推进量，用来算滚动相位 */
    travel: number;
}

/** 相机到最远一环的距离 */
export const TUNNEL_FAR = 900;
/** 相机到最近一环的距离 */
export const TUNNEL_NEAR = 40;
/** 焦距：越大越接近正交投影 */
export const TUNNEL_FOCAL = 300;
/** 每圈的细分数 */
export const TUNNEL_SEGMENTS = 48;
/** 环被频谱咬出的深度：越大，锯齿越明显 */
export const TUNNEL_BITE = 0.75;

/**
 * 建一条隧道。
 *
 * 环均匀分布在「远 → 近」之间。
 */
export function createTunnel(count: number): ITunnelState {
    const capacity = Math.max(2, Math.floor(count));
    const rings: ITunnelRing[] = [];
    const step = (TUNNEL_FAR - TUNNEL_NEAR) / capacity;
    for (let i = 0; i < capacity; i++) {
        rings.push({
            z: TUNNEL_NEAR + step * i,
            speed: 1,
            hueShift: 0,
        });
    }
    return { rings, travel: 0 };
}

/**
 * 推进隧道。
 *
 * @param speed 基础推进速度（世界单位/秒）
 */
export function updateTunnel(
    state: ITunnelState,
    dt: number,
    speed: number,
): ITunnelState {
    const step = Math.min(0.1, Math.max(0, dt));
    state.travel += step * speed;
    const range = TUNNEL_FAR - TUNNEL_NEAR;

    for (const ring of state.rings) {
        ring.z -= step * speed * ring.speed;
        // 冲到镜头前就绕回远端
        if (ring.z < TUNNEL_NEAR) {
            ring.z += range;
        }
    }
    return state;
}

/**
 * 按频谱生成一圈环的形状倍率。
 *
 * 倍率与半径无关，可以一帧算一次、给所有环复用 ——
 * 26 圈环每帧各采样一遍频谱纯属浪费。
 *
 * @param profile 频谱剖面（0..1）
 * @param segments 细分数
 * @param bite 咬合深度：0 = 正圆，越大锯齿越深
 */
export function buildTunnelShape(
    profile: Float32Array,
    segments: number = TUNNEL_SEGMENTS,
    bite: number = TUNNEL_BITE,
): Float32Array {
    const count = Math.max(3, Math.floor(segments));
    const shape = new Float32Array(count);
    if (!profile || profile.length === 0) {
        shape.fill(1);
        return shape;
    }

    for (let i = 0; i < count; i++) {
        const u = i / count;
        const index = Math.min(
            profile.length - 1,
            Math.floor(u * profile.length),
        );
        shape[i] = 1 + profile[index] * bite;
    }
    return shape;
}

/**
 * 按频谱生成一圈环的形状。
 *
 * 环的每个角度对应一个频段：该频段越响，环在这个方向上就鼓得越出去，
 * 于是整圈环被「咬」出一圈锯齿。
 *
 * @param profile 频谱剖面（0..1）
 * @param baseRadius 基础半径
 * @param segments 细分数
 * @returns 半径数组，长度 = segments
 */
export function buildTunnelRing(
    profile: Float32Array,
    baseRadius: number,
    segments: number = TUNNEL_SEGMENTS,
): Float32Array {
    const shape = buildTunnelShape(profile, segments);
    const radii = new Float32Array(shape.length);
    for (let i = 0; i < shape.length; i++) {
        radii[i] = shape[i] * baseRadius;
    }
    return radii;
}

/**
 * 把一圈环投影到屏幕上。
 *
 * @param radii 环的半径数组
 * @param z 深度（离摄像机越远越小）
 * @param zoom 镜头推近系数（1 = 不推近）
 * @param cx 画面中心 x
 * @param cy 画面中心 y
 * @returns 屏幕坐标 [x0, y0, x1, y1, ...]
 */
export function projectTunnelRing(
    radii: Float32Array,
    z: number,
    zoom: number,
    cx: number,
    cy: number,
): Float32Array {
    const count = radii.length;
    const points = new Float32Array(count * 2);
    const scale = (TUNNEL_FOCAL / (TUNNEL_FOCAL + z)) * zoom;

    for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        points[i * 2] = cx + Math.cos(angle) * radii[i] * scale;
        points[i * 2 + 1] = cy + Math.sin(angle) * radii[i] * scale * 0.72;
    }
    return points;
}

/**
 * 深度系数：0 = 最近，1 = 最远。
 */
export function tunnelDepthFactor(z: number): number {
    const factor =
        (z - TUNNEL_NEAR) / (TUNNEL_FAR - TUNNEL_NEAR);
    return factor < 0 ? 0 : factor > 1 ? 1 : factor;
}
