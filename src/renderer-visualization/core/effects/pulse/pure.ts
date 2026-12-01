/**
 * 脉冲冲击（pulse）的纯几何计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 一个正在扩散的圆环 */
export interface IPulseRing {
    /** 当前半径（像素） */
    radius: number;
    /** 扩张速度（像素/秒） */
    speed: number;
    /** 透明度 0..1 */
    alpha: number;
    /** 线宽（像素） */
    width: number;
    /** 色相偏移（度） */
    hueShift: number;
    /** 是否正在使用 */
    active: boolean;
}

/** 圆环池 */
export interface IRingPool {
    rings: IPulseRing[];
    /** 下一个要用的槽位（环形复用） */
    cursor: number;
}

/** 生成一个圆环的参数 */
export interface ISpawnRingOptions {
    /** 起始半径 */
    radius?: number;
    /** 起始速度 */
    speed?: number;
    /** 起始透明度 */
    alpha?: number;
    /** 线宽 */
    width?: number;
    /** 色相偏移 */
    hueShift?: number;
}

/** 圆环能扩到多大就消失 */
const MAX_RADIUS = 1400;

/**
 * 建一个空池。
 *
 * 固定容量 + 环形复用：节拍密集时也不会不停 new 对象。
 */
export function createRingPool(count: number): IRingPool {
    const capacity = Math.max(1, Math.floor(count));
    const rings: IPulseRing[] = [];
    for (let i = 0; i < capacity; i++) {
        rings.push({
            radius: 0,
            speed: 0,
            alpha: 0,
            width: 1,
            hueShift: 0,
            active: false,
        });
    }
    return { rings, cursor: 0 };
}

/**
 * 放出一个新圆环（复用最老的槽位）。
 */
export function spawnRing(
    pool: IRingPool,
    options: ISpawnRingOptions = {},
): IPulseRing {
    const ring = pool.rings[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.rings.length;

    ring.radius = options.radius ?? 0;
    ring.speed = options.speed ?? 260;
    ring.alpha = options.alpha ?? 1;
    ring.width = options.width ?? 2;
    ring.hueShift = options.hueShift ?? 0;
    ring.active = true;
    return ring;
}

/**
 * 推进所有圆环。
 *
 * 速度会衰减（阻力），透明度也会衰减 —— 环扩散得越远越淡。
 */
export function updateRingPool(pool: IRingPool, dt: number): void {
    const step = Math.min(0.1, Math.max(0, dt));
    for (const ring of pool.rings) {
        if (!ring.active) {
            continue;
        }
        ring.radius += ring.speed * step;
        ring.speed *= 0.985;
        ring.alpha -= step * 0.55;
        if (ring.alpha <= 0 || ring.radius > MAX_RADIUS) {
            ring.active = false;
            ring.alpha = 0;
        }
    }
}

/**
 * 取出正在显示的圆环。
 */
export function collectActiveRings(pool: IRingPool): IPulseRing[] {
    return pool.rings.filter((ring) => ring.active && ring.alpha > 0);
}

/**
 * 节拍来了要放几个环。
 *
 * 强节拍放两个（一个粗一个细），弱节拍放一个 —— 冲击要有层次。
 */
export function ringsPerBeat(beat: number): number {
    if (beat > 0.66) {
        return 2;
    }
    if (beat > 0.25) {
        return 1;
    }
    return 0;
}
