/**
 * 霓虹光隧（neonTunnel）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 环的数量 */
export const NEON_RING_COUNT = 40;
/** 速度线的数量 */
export const NEON_STREAK_COUNT = 46;
/** 半径的指数步进：每进一格半径乘这个数 */
export const NEON_RADIUS_STEP = 1.155;
/** 最小半径（像素） */
export const NEON_BASE_RADIUS = 7;
/** 深度上限：z 到这里时半径已经远超屏幕 */
export const NEON_MAX_Z = 35;
/** 反馈衰减：每帧把上一帧的透明度削掉多少（越小拖得越久） */
export const NEON_FEEDBACK_FADE = 0.11;
/** 反馈缩放：每帧把画面放大多少（大于 1 才显得在往深处走） */
export const NEON_FEEDBACK_SCALE = 1.018;
/** 反馈旋转：每帧转多少度 */
export const NEON_FEEDBACK_ROTATION = 0.32;

/** 霓虹状态 */
export interface INeonState {
    /** 推进相位（深度单位） */
    phase: number;
}

/** 建一个空的霓虹状态 */
export function createNeonState(): INeonState {
    return { phase: 0 };
}

/**
 * 推进相位。
 *
 * @param speed 推进速度（深度单位/秒）
 */
export function updateNeonState(
    state: INeonState,
    dt: number,
    speed: number,
): INeonState {
    const step = Math.min(0.1, Math.max(0, dt));
    state.phase += step * speed;
    if (state.phase >= NEON_MAX_Z) {
        state.phase -= NEON_MAX_Z;
    }
    return state;
}

/**
 * 某个环当前的深度。
 *
 * 环本身是固定的一圈圈，相位推进时它们一起往外挪；
 * 深度超过上限就绕回最内圈，于是画面永远是「从中心不断长出来」。
 */
export function neonRingZ(phase: number, zOffset: number): number {
    const z = (phase + zOffset) % NEON_MAX_Z;
    return z < 0 ? z + NEON_MAX_Z : z;
}

/** 某个深度上的半径（像素） */
export function neonRingRadius(z: number): number {
    return NEON_BASE_RADIUS * Math.pow(NEON_RADIUS_STEP, z);
}

/**
 * 某个深度上的透明度。
 *
 * 越靠外越淡 —— 外圈的环正在离开观众，应该先隐没。
 */
export function neonRingAlpha(z: number): number {
    const t = z / NEON_MAX_Z;
    const fade = 1 - t;
    return fade * fade * 0.9;
}

/** 环的线宽（像素）：越靠外越细 */
export function neonRingWidth(z: number): number {
    const t = z / NEON_MAX_Z;
    return Math.max(0.6, (1 - t) * 4.2 + 0.6);
}

/** 一条速度线 */
export interface INeonStreak {
    /** 角度（弧度） */
    angle: number;
    /** 深度偏移 */
    zOffset: number;
    /** 相对速度倍率 */
    speedScale: number;
}

/** 建一组速度线 */
export function createNeonStreaks(
    count: number = NEON_STREAK_COUNT,
): INeonStreak[] {
    const capacity = Math.max(1, Math.floor(count));
    const streaks: INeonStreak[] = [];
    for (let i = 0; i < capacity; i++) {
        streaks.push({
            angle: (i / capacity) * Math.PI * 2 + Math.random() * 0.6,
            zOffset: Math.random() * NEON_MAX_Z,
            speedScale: 0.6 + Math.random() * 1.4,
        });
    }
    return streaks;
}

/**
 * 推进速度线。
 *
 * 速度线比环跑得快 —— 视差感就是这么来的。
 */
export function updateNeonStreaks(
    streaks: INeonStreak[],
    dt: number,
    speed: number,
): INeonStreak[] {
    const step = Math.min(0.1, Math.max(0, dt));
    for (const streak of streaks) {
        streak.zOffset += step * speed * streak.speedScale;
        if (streak.zOffset >= NEON_MAX_Z) {
            streak.zOffset -= NEON_MAX_Z;
        }
    }
    return streaks;
}
