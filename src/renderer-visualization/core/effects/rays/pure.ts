/**
 * 光芒四射（rays）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— 这样 `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../rays.ts`，它只负责「调这里的数学 + 画画」。
 */

import { clamp, computeSpectrumBands } from "../shared/pure.ts";

/** 一束光芒的几何 */
export interface IRayGeometry {
    /** 每条光线的角度（弧度） */
    angles: Float32Array;
    /** 每条光线的长度（从画面中心算起，CSS 像素） */
    lengths: Float32Array;
    /** 每条光线的粗细（CSS 像素） */
    widths: Float32Array;
    /** 每条光线对应的频谱能量 0..1 */
    energies: Float32Array;
    /** 每条光线的起点坐标：[x, y, ...] */
    bases: Float32Array;
    /** 每条光线的末端坐标：[x, y, ...] */
    tips: Float32Array;
    /** 光线数量 */
    count: number;
}

/** 计算光芒的入参 */
export interface IRayOptions {
    /** 光线数量 */
    count: number;
    /** 画面中心 */
    centerX: number;
    centerY: number;
    /** 光线的起始半径（离中心多近开始画） */
    innerRadius: number;
    /** 光线的最大长度 */
    maxLength: number;
    /** 频谱剖面（低频在左） */
    profile: Float32Array;
    /** 时间（秒） */
    time: number;
    /** 节拍脉冲 0..1 */
    pulse: number;
    /** 画面抖动强度 0..1 */
    shake: number;
    /** 角度摆动幅度（弧度） */
    wobble: number;
}

/** 音频对光芒的驱动 */
export interface IRayDrive {
    /** 整体亮度 0..1（低频驱动） */
    brightness: number;
    /** 中心核强度 0..1（中频驱动） */
    core: number;
    /** 光线粗细 0..1（高频驱动） */
    thickness: number;
}

/** 画面变换（冲击作用在「位置」维度上） */
export interface IRayTransform {
    /** 横向位移（像素） */
    offsetX: number;
    /** 纵向位移（像素） */
    offsetY: number;
    /** 围绕画面中心的缩放：1 = 不推近 */
    scale: number;
}

const TWO_PI = Math.PI * 2;

/**
 * 把角度映射到频谱位置上，取那一格的能量。
 *
 * 角度 0（正右方）对应频谱最左边（低频），于是低频从右边打出来，
 * 高频从左边打出来——转一圈能听出频段的分布。
 */
export function sampleRayEnergy(
    profile: Float32Array,
    angle: number,
): number {
    if (!profile || profile.length === 0) {
        return 0;
    }
    // 先把角度绕回 [0, 2π)：直接 +2π 会把 0 变成 1（末尾一格）
    const wrapped = (((angle % TWO_PI) + TWO_PI) % TWO_PI);
    const u = wrapped / TWO_PI;
    const index = Math.min(profile.length - 1, Math.floor(u * profile.length));
    const value = profile[index];
    return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

/**
 * 算出一束放射状光线。
 *
 * - 角度：均匀分布 + 每条自己的摆动（相位由索引散列决定，可复现）
 * - 长度：该角度对应的频谱能量决定，短的长，长的更亮
 * - 冲击：节拍让整束光线暴涨；抖动让光芒散开
 */
export function buildRays(options: IRayOptions): IRayGeometry {
    const count = Math.max(0, Math.floor(options.count));
    const angles = new Float32Array(count);
    const lengths = new Float32Array(count);
    const widths = new Float32Array(count);
    const energies = new Float32Array(count);
    const bases = new Float32Array(count * 2);
    const tips = new Float32Array(count * 2);

    if (count === 0) {
        return { angles, lengths, widths, energies, bases, tips, count };
    }

    const {
        centerX,
        centerY,
        innerRadius,
        maxLength,
        profile,
        time,
        pulse,
        shake,
        wobble,
    } = options;

    const pulseGain = 1 + clamp(pulse, 0, 1) * 0.6;
    const shakeAmount = clamp(shake, 0, 1);
    const span = Math.max(0, maxLength - innerRadius);

    for (let i = 0; i < count; i++) {
        const base = (i / count) * TWO_PI;
        // 每条光线自己的摆动相位与速度（散列 → 同一索引永远同一个值）
        const phase = hashUnit(i) * TWO_PI;
        const speed = 0.5 + hashUnit(i + 7919) * 0.9;
        const swing = Math.sin(time * speed + phase) * wobble;
        // 抖动时光芒散开：每条光线朝各自的方向被推开一点
        const scatter = (hashUnit(i + 104729) * 2 - 1) * shakeAmount * 0.3;

        const angle = base + swing + scatter;
        const energy = sampleRayEnergy(profile, angle);
        const length =
            innerRadius + span * (0.18 + energy * 0.82) * pulseGain;
        const width = (1 + energy * 3.2) * (1 + clamp(pulse, 0, 1) * 0.45);

        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        angles[i] = angle;
        lengths[i] = length;
        widths[i] = width;
        energies[i] = energy;
        bases[i * 2] = centerX + cos * innerRadius;
        bases[i * 2 + 1] = centerY + sin * innerRadius;
        tips[i * 2] = centerX + cos * length;
        tips[i * 2 + 1] = centerY + sin * length;
    }

    return { angles, lengths, widths, energies, bases, tips, count };
}

/**
 * 中心亮核的半径。
 *
 * 节拍时核心暴涨，爆闪时再涨一截 —— 光芒的「冲击感」主要来自这个核心。
 */
export function resolveRayCore(
    radius: number,
    pulse: number,
    flash: number,
): number {
    const base = Math.max(0, radius);
    return (
        base *
        (1 +
            clamp(pulse, 0, 1) * 0.9 +
            clamp(flash, 0, 1) * 0.6)
    );
}

/**
 * 把频谱分成「亮度 / 核心 / 粗细」三路驱动。
 *
 * - 低频 → 整体亮度（低频撑起整片光芒的亮度）
 * - 中频 → 中心核强度
 * - 高频 → 光线粗细（镲片让光芒变毛）
 */
export function computeRayDrive(profile: Float32Array): IRayDrive {
    const bands = computeSpectrumBands(profile);
    return {
        brightness: clamp(bands.low * 1.5, 0, 1),
        core: clamp(bands.mid * 1.2, 0, 1),
        thickness: clamp(bands.high * 1.8, 0, 1),
    };
}

/**
 * 算出画面该往哪儿挪、放大多少。
 *
 * 抖动幅度跟画布尺寸挂钩，时间参与相位计算，保证同一时刻的结果可复现。
 */
export function resolveRayTransform(
    width: number,
    height: number,
    shake: number,
    zoom: number,
    time: number,
): IRayTransform {
    const amount = clamp(shake, 0, 1);
    return {
        offsetX: Math.sin(time * 41.3) * amount * width * 0.01,
        offsetY: Math.cos(time * 33.1) * amount * height * 0.008,
        // 只允许推近，不允许缩小
        scale: Math.max(1, zoom),
    };
}

/**
 * 把索引散列成 0..1 的确定性伪随机数。
 *
 * 用整数位运算而不是 `Math.sin`，保证同一个索引在任何机器上都是同一个值
 * （光芒的分布不能每次切歌就换一副脸）。
 */
function hashUnit(index: number): number {
    let x = (index + 1) >>> 0;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
}
