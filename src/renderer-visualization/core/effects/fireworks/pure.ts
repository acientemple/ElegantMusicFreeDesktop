/**
 * 烟花的爆炸方案计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 早先这个效果只在节拍时炸一次，**炸在哪、炸多大全是随机数** ——
 * 于是音乐换不换曲子，它都在同样几个地方炸同样大的烟花。
 * 现在爆炸的**位置与规模由频谱决定**：
 *
 * - **炸点横坐标 = 当前最响的频段在频谱里的位置**
 *   （低音响 → 烟花在左边炸，高音亮 → 在右边炸）
 * - **炸点纵坐标 = 中频能量**（旋律所在的那一段，中频一上来炸得更高）
 * - **粒子数 = 低频能量**（低频推动鼓点，鼓点重就炸得满）
 * - **初速 = 高频能量**（高频多则火星四散）
 * - **色相偏移 = 谱心**（音色越亮，烟花越偏冷色）
 */

/** 一场爆炸的方案 */
export interface IExplosionPlan {
    /** 炸点横坐标 0..1（相对画面宽度） */
    x: number;
    /** 炸点纵坐标 0..1（相对画面高度） */
    y: number;
    /** 粒子数 */
    count: number;
    /** 初速基准（像素/秒） */
    speed: number;
    /** 色相偏移（度） */
    hue: number;
}

/** 粒子数下限 */
export const FIREWORK_MIN_SPARKS = 18;
/** 粒子数上限 */
export const FIREWORK_MAX_SPARKS = 72;
/** 初速下限 */
export const FIREWORK_MIN_SPEED = 70;
/** 初速上限 */
export const FIREWORK_MAX_SPEED = 230;

/**
 * 规划一场爆炸。
 *
 * @param peakPosition 当前最响频段的位置 0..1
 * @param low          低频能量 0..1
 * @param mid          中频能量 0..1
 * @param high         高频能量 0..1
 * @param centroid     谱心 0..1（音色明亮度）
 */
export function planExplosion(
    peakPosition: number,
    low: number,
    mid: number,
    high: number,
    centroid: number,
): IExplosionPlan {
    const peak = Math.max(0, Math.min(1, peakPosition));
    const lowEnergy = Math.max(0, Math.min(1, low));
    const midEnergy = Math.max(0, Math.min(1, mid));
    const highEnergy = Math.max(0, Math.min(1, high));
    const bright = Math.max(0, Math.min(1, centroid));

    // 炸点横坐标：跟着最响的频段走，但限制在画面中间偏内的范围，
    // 免得炸到画外看不见
    const x = 0.18 + peak * 0.64;

    // 炸点纵坐标：中频越强炸得越靠上（0.12 ~ 0.58）
    const y = 0.58 - midEnergy * 0.46;

    // 粒子数：低频推动
    const count = Math.round(
        FIREWORK_MIN_SPARKS +
            lowEnergy * (FIREWORK_MAX_SPARKS - FIREWORK_MIN_SPARKS),
    );

    // 初速：高频让它散得更开
    const speed =
        FIREWORK_MIN_SPEED +
        highEnergy * (FIREWORK_MAX_SPEED - FIREWORK_MIN_SPEED);

    // 色相：音色越亮越偏冷（蓝紫），越闷越偏暖（橙红）
    const hue = (bright - 0.5) * 120;

    return { x, y, count, speed, hue };
}

/**
 * 平滑峰值位置。
 *
 * 频谱的峰值位置每帧都在变，直接拿来当炸点会到处乱跳。
 * 用指数平滑让炸点**跟着旋律游走**，而不是抖成一片。
 */
export function smoothPeakPosition(
    previous: number,
    current: number,
    dt: number,
    responsiveness = 3.5,
): number {
    if (!Number.isFinite(previous) || previous <= 0) {
        return current;
    }
    const k = Math.max(0, Math.min(1, responsiveness * Math.max(0, dt)));
    return previous + (current - previous) * k;
}

/** 把一个角度与速度转成速度分量 */
export function sparkVelocity(
    angle: number,
    speed: number,
): { vx: number; vy: number } {
    return {
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
    };
}
