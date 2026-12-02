/**
 * 星尘脉冲（starburst）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 星尘粒子的总数上限 */
export const STAR_MAX_COUNT = 360;
/** 冲击波环的同时存在上限 */
export const WAVE_MAX_COUNT = 12;
/** 粒子每帧的速度保留系数（越小停得越快） */
export const STAR_DRAG = 0.94;
/** 冲击波环每秒扩散多少像素 */
export const WAVE_SPEED = 420;

/** 一颗星尘 */
export interface IStar {
    /** 位置 x */
    x: number;
    /** 位置 y */
    y: number;
    /** 速度 x */
    vx: number;
    /** 速度 y */
    vy: number;
    /** 剩余寿命（秒） */
    life: number;
    /** 初始寿命（秒） */
    maxLife: number;
    /** 半径（像素） */
    size: number;
    /** 色相偏移（度） */
    hueShift: number;
}

/** 一个冲击波环 */
export interface IShockwave {
    /** 中心 x */
    x: number;
    /** 中心 y */
    y: number;
    /** 当前半径 */
    radius: number;
    /** 剩余寿命（秒） */
    life: number;
    /** 初始寿命（秒） */
    maxLife: number;
    /** 色相偏移（度） */
    hueShift: number;
}

/** 星尘场状态 */
export interface IStarfieldState {
    stars: IStar[];
    waves: IShockwave[];
}

/** 建一个空的星尘场 */
export function createStarfieldState(): IStarfieldState {
    return { stars: [], waves: [] };
}

/**
 * 生成一次爆发。
 *
 * 粒子沿随机方向飞出，并带一点切向的涡旋分量 ——
 * 全是纯径向的话，画面会像烟花那样「炸开」而不是「旋转」。
 *
 * @param energy 爆发能量 0..1，决定粒子数量与初速
 */
export function spawnStarBurst(
    state: IStarfieldState,
    cx: number,
    cy: number,
    energy: number,
    hueShift: number,
): void {
    const strength = Math.max(0, Math.min(1, energy));
    const count = Math.round(8 + strength * 46);
    const baseSpeed = 90 + strength * 260;

    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = baseSpeed * (0.35 + Math.random() * 0.9);
        const swirl = (Math.random() - 0.5) * 0.7;
        const life = 0.8 + Math.random() * 1.7;
        state.stars.push({
            x: cx,
            y: cy,
            vx: Math.cos(angle) * speed - Math.sin(angle) * speed * swirl,
            vy: Math.sin(angle) * speed + Math.cos(angle) * speed * swirl,
            life,
            maxLife: life,
            size: 1 + Math.random() * 2.4,
            hueShift: hueShift + (Math.random() * 40 - 20),
        });
    }

    while (state.stars.length > STAR_MAX_COUNT) {
        state.stars.shift();
    }
}

/** 生成一个冲击波环 */
export function spawnShockwave(
    state: IStarfieldState,
    x: number,
    y: number,
    hueShift: number,
    life: number = 0.75,
): void {
    state.waves.push({
        x,
        y,
        radius: 0,
        life,
        maxLife: life,
        hueShift,
    });
    while (state.waves.length > WAVE_MAX_COUNT) {
        state.waves.shift();
    }
}

/**
 * 推进整个星尘场。
 *
 * 粒子受阻尼减速、寿命到头就消失；冲击波环向外扩散直到寿命结束。
 */
export function updateStarfield(
    state: IStarfieldState,
    dt: number,
): IStarfieldState {
    const step = Math.min(0.1, Math.max(0, dt));
    // 阻尼按 60fps 归一化：掉帧时减速快慢不变
    const drag = Math.pow(STAR_DRAG, step * 60);

    for (let i = state.stars.length - 1; i >= 0; i--) {
        const star = state.stars[i];
        star.life -= step;
        if (star.life <= 0) {
            state.stars.splice(i, 1);
            continue;
        }
        star.x += star.vx * step;
        star.y += star.vy * step;
        star.vx *= drag;
        star.vy *= drag;
    }

    for (let i = state.waves.length - 1; i >= 0; i--) {
        const wave = state.waves[i];
        wave.life -= step;
        if (wave.life <= 0) {
            state.waves.splice(i, 1);
            continue;
        }
        wave.radius += WAVE_SPEED * step;
    }

    return state;
}

/** 粒子的透明度 0..1：出生时亮，随寿命淡出 */
export function starAlpha(star: IStar): number {
    const t = star.life / star.maxLife;
    return t < 0 ? 0 : t * t;
}

/** 冲击波环的透明度 0..1 */
export function waveAlpha(wave: IShockwave): number {
    const t = wave.life / wave.maxLife;
    return t < 0 ? 0 : t * t * t;
}
