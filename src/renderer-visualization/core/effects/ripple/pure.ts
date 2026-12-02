/**
 * 水波荡漾（ripple）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 涟漪扩散速度（像素/秒） */
export const RIPPLE_SPEED = 235;
/** 相邻两圈涟漪的波长（像素） */
export const RIPPLE_WAVELENGTH = 42;
/** 每个波源同时展开的圈数 */
export const RIPPLE_RING_COUNT = 7;
/** 波源的最长寿命（秒） */
export const RIPPLE_LIFETIME = 4.6;
/** 一圈涟漪的细分数 */
export const RIPPLE_SEGMENTS = 54;
/** 同时存活的波源上限 */
export const RIPPLE_MAX_SOURCES = 24;

/** 一个涟漪波源 */
export interface IRippleSource {
    /** 中心 x（CSS 像素） */
    x: number;
    /** 中心 y */
    y: number;
    /** 诞生时刻（秒） */
    t0: number;
    /** 强度 */
    amp: number;
    /** 色相偏移（度） */
    hueShift: number;
    /** 扩散速度倍率：低频越猛，涟漪荡得越快 */
    speed: number;
    /** 边缘粗糙度：高频越碎，涟漪的边越毛 */
    roughness: number;
}

/** 涟漪状态 */
export interface IRippleState {
    sources: IRippleSource[];
}

/** 建一个空的涟漪状态 */
export function createRippleState(): IRippleState {
    return { sources: [] };
}

/**
 * 加一个波源。
 *
 * 超出上限时丢最老的那个 —— 波源是按时间顺序生成的，
 * 最新的波源总是画在最上层，把最老的丢掉正好符合视觉。
 *
 * @param speed 扩散速度倍率（1 = 标准速度）
 * @param roughness 边缘粗糙度（1 = 标准）
 */
export function addRippleSource(
    state: IRippleState,
    x: number,
    y: number,
    t0: number,
    amp: number,
    hueShift: number,
    speed: number = 1,
    roughness: number = 1,
): void {
    state.sources.push({ x, y, t0, amp, hueShift, speed, roughness });
    while (state.sources.length > RIPPLE_MAX_SOURCES) {
        state.sources.shift();
    }
}

/** 清掉寿命已尽的波源 */
export function advanceRippleState(state: IRippleState, now: number): void {
    for (let i = state.sources.length - 1; i >= 0; i--) {
        if (now - state.sources[i].t0 > RIPPLE_LIFETIME) {
            state.sources.splice(i, 1);
        }
    }
}

/**
 * 第 index 圈涟漪的半径（像素）。
 *
 * 半径随波源年龄线性扩张，后面每一圈滞后一个波长 —— 于是画面上
 * 看到的是一串同心圆，而不是一个单独扩大的圆。
 *
 * @param speed 扩散速度倍率：低频越猛，涟漪荡得越快
 */
export function rippleRingRadius(
    age: number,
    index: number,
    speed: number = 1,
): number {
    return age * RIPPLE_SPEED * speed - index * RIPPLE_WAVELENGTH;
}

/**
 * 第 index 圈涟漪的透明度。
 *
 * 随寿命衰减、随圈数变弱，两者相乘后越外圈越淡。
 */
export function rippleRingAlpha(age: number, index: number, amp: number): number {
    if (age < 0 || age > RIPPLE_LIFETIME) {
        return 0;
    }
    const fade = Math.pow(1 - age / RIPPLE_LIFETIME, 1.7);
    const falloff = 1 - index / (RIPPLE_RING_COUNT + 1);
    return Math.max(0, amp * fade * falloff * 0.5);
}

/**
 * 圆环的形状扰动。
 *
 * 正圆看着像几何图形，不像水波；叠两段不同频率的正弦，
 * 圆环就有了起伏的边。
 *
 * @param roughness 边缘粗糙度：高频越多，涟漪的边越毛躁
 */
export function rippleWobble(
    angle: number,
    age: number,
    index: number,
    roughness: number = 1,
): number {
    const r = Math.max(0, roughness);
    return (
        1 +
        0.02 * r * Math.sin(3 * angle + age * 1.7 + index * 0.7) +
        0.013 * r * Math.sin(7 * angle - age * 2.2 + index)
    );
}

/** 圈的线宽（像素）：越靠外越细 */
export function rippleRingWidth(index: number): number {
    return Math.max(0.6, 2.7 - index * 0.28);
}
