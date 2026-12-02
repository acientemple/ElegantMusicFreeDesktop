/**
 * 粒子的发射计划计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 早先这个效果从画面底部**随机**位置发射随机方向的粒子 ——
 * 音乐只决定「发射多少颗」，往哪儿飞全看运气。
 * 现在改成：**发射口按频段在底部排开**，低频在左、高频在右，
 * 该频段有多响，喷口就喷多高、喷多久。
 * 于是画面成了一道随旋律起伏的喷泉：低音区在左边隆起，高音区在右边细碎。
 */

/** 一个发射口 */
export interface IEmitter {
    /** 发射口横坐标 0..1 */
    x: number;
    /** 该频段的能量 0..1 */
    energy: number;
    /** 发射速度（像素/秒） */
    speed: number;
    /** 粒子寿命（秒） */
    lifetime: number;
    /** 发射角度（弧度，0 = 正右，-PI/2 = 正上） */
    angle: number;
}

/** 发射口数量 */
export const PARTICLE_EMITTER_COUNT = 12;
/** 最小初速 */
export const PARTICLE_MIN_SPEED = 60;
/** 最大初速 */
export const PARTICLE_MAX_SPEED = 260;
/** 最小寿命 */
export const PARTICLE_MIN_LIFE = 0.6;
/** 最大寿命 */
export const PARTICLE_MAX_LIFE = 2.2;

/**
 * 按频谱规划本帧的发射口。
 *
 * @param profile   频谱剖面（0..1）
 * @param emitterCount 发射口数量
 */
export function planEmitters(
    profile: Float32Array,
    emitterCount = PARTICLE_EMITTER_COUNT,
): IEmitter[] {
    const emitters: IEmitter[] = [];
    const count = profile?.length ?? 0;
    if (count === 0 || emitterCount <= 0) {
        return emitters;
    }
    const bands = Math.max(1, Math.min(count, emitterCount));
    for (let band = 0; band < bands; band++) {
        const from = Math.floor((band / bands) * count);
        const to = Math.max(from + 1, Math.floor(((band + 1) / bands) * count));
        let energy = 0;
        for (let i = from; i < to && i < count; i++) {
            if (profile[i] > energy) {
                energy = profile[i];
            }
        }
        if (energy <= 0.02) {
            continue;
        }
        // 频段 → 横向位置：低频在左，高频在右
        const x = (band + 0.5) / bands;
        const speed =
            PARTICLE_MIN_SPEED +
            energy * (PARTICLE_MAX_SPEED - PARTICLE_MIN_SPEED);
        const lifetime =
            PARTICLE_MIN_LIFE +
            energy * (PARTICLE_MAX_LIFE - PARTICLE_MIN_LIFE);
        // 向上喷，扇形展开一点（中间的喷口张得更开）
        const spread = 0.5;
        const angle =
            -Math.PI / 2 + ((band + 0.5) / bands - 0.5) * spread;
        emitters.push({ x, energy, speed, lifetime, angle });
    }
    return emitters;
}
