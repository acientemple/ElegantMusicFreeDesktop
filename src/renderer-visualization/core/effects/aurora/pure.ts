/**
 * 极光（aurora）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— 这样 `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../aurora.ts`，它只负责「调这里的数学 + 画画」。
 */

import { clamp, computeSpectrumBands } from "../shared/pure.ts";

/** 光幕（一层）的参数 */
export interface IAuroraLayer {
    /** 层序号：0 = 最靠后（最暗），越大越靠前 */
    index: number;
    /** 基准垂直位置：0 = 画面顶部，1 = 画面底部 */
    baseY: number;
    /** 光幕高度系数（相对 bandHeight），越靠前的层越厚 */
    heightScale: number;
    /** 主波形：横向周期数（横向铺开几个波） */
    waveFrequency: number;
    /** 主波形：时间流速（周/秒） */
    waveSpeed: number;
    /** 主波形：初始相位 */
    phase: number;
    /** 副波形：横向周期数 */
    secondaryFrequency: number;
    /** 副波形：时间流速（周/秒，负数 = 反向流） */
    secondarySpeed: number;
    /** 副波形：初始相位 */
    secondaryPhase: number;
    /** 横向漂移速度：波形整体往一个方向平移 */
    driftSpeed: number;
    /** 色相偏移（度）：层与层错开，避免糊成一片 */
    hueShift: number;
}

/** 光幕的一条带子（上边缘 + 下边缘） */
export interface IAuroraRibbon {
    /** 上边缘的纵坐标（CSS 像素） */
    tops: Float32Array;
    /** 下边缘的纵坐标（CSS 像素） */
    bottoms: Float32Array;
    /** 上边缘的最低点（用来定渐变起点） */
    minTop: number;
    /** 下边缘的最高点（用来定渐变终点） */
    maxBottom: number;
    /** 采样点数 */
    columns: number;
}

/** 计算光幕的入参 */
export interface IAuroraRibbonOptions {
    /** 时间（秒） */
    time: number;
    /** 细节抖动强度 0..1（高频能量） */
    detail: number;
    /** 上涌量 0..1（节拍冲击） */
    surge: number;
    /** 波形振幅（像素） */
    amplitude: number;
    /** 光幕厚度（像素） */
    bandHeight: number;
}

/** 音频对光幕的驱动 */
export interface IAuroraDrive {
    /** 整体亮度 0..1（低频驱动） */
    brightness: number;
    /** 光幕高度 0..1（中频驱动） */
    height: number;
    /** 细节抖动 0..1（高频驱动） */
    detail: number;
}

/** 画面变换（冲击作用在「位置」维度上） */
export interface IAuroraTransform {
    /** 横向位移（像素） */
    offsetX: number;
    /** 纵向位移（像素） */
    offsetY: number;
    /** 围绕画面中心的缩放：1 = 不推近 */
    scale: number;
}

/** 层数上限：每层都要建一条渐变，超过 5 层纯属浪费 */
const MAX_LAYERS = 5;

/**
 * 造出几层光幕。
 *
 * 参数全是算出来的（没有随机数），所以每次运行形态一致，
 * 切歌回来不会「换了一堆没见过的光幕」。
 */
export function createAuroraLayers(count = 4): IAuroraLayer[] {
    const layers = Math.max(1, Math.min(MAX_LAYERS, Math.floor(count)));
    const result: IAuroraLayer[] = [];

    for (let i = 0; i < layers; i++) {
        // t = 0 是最靠后的一层，t = 1 是最靠前的一层
        const t = layers > 1 ? i / (layers - 1) : 0;
        result.push({
            index: i,
            baseY: 0.16 + t * 0.5,
            heightScale: 0.72 + t * 0.5,
            waveFrequency: 1.4 + t * 2.2,
            waveSpeed: 0.16 + t * 0.12,
            phase: t * 2.4,
            secondaryFrequency: 3.2 + t * 3.4,
            secondarySpeed: -(0.1 + t * 0.08),
            secondaryPhase: t * 1.7 + 0.9,
            driftSpeed: 0.03 + t * 0.02,
            hueShift: -40 + t * 80,
        });
    }

    return result;
}

/**
 * 采样某一层在某一点上的波形位移（-1..1）。
 *
 * 两段正弦叠加：主波形负责大形（缓慢起伏的光幕），
 * 副波形负责细节；高频能量（detail）只放大副波形，
 * 于是「细节抖动」不会把整个光幕的形状弄乱。
 *
 * `u` 是横向位置（0..1），允许越界 —— 波形本来就该往一个方向流。
 */
export function sampleAuroraWave(
    layer: IAuroraLayer,
    u: number,
    time: number,
    detail = 0,
): number {
    const jitter = 1 + clamp(detail, 0, 1) * 0.9;
    const drift = u + time * layer.driftSpeed;

    const primary = Math.sin(
        (drift * layer.waveFrequency + time * layer.waveSpeed) * Math.PI * 2 +
            layer.phase,
    );
    const secondary = Math.sin(
        (drift * layer.secondaryFrequency + time * layer.secondarySpeed) *
            Math.PI * 2 +
            layer.secondaryPhase,
    );

    return clamp(primary * 0.62 + secondary * 0.38 * jitter, -1, 1);
}

/**
 * 分配一份光幕缓冲。
 *
 * 每帧重新 new 会在 60fps 下制造 GC 压力，缓冲由调用方持有、尺寸不变时复用。
 */
export function createAuroraRibbon(columns: number): IAuroraRibbon {
    const cols = Math.max(0, Math.floor(columns));
    return {
        tops: new Float32Array(cols),
        bottoms: new Float32Array(cols),
        minTop: 0,
        maxBottom: 0,
        columns: cols,
    };
}

/**
 * 把光幕的上下边缘算出来（就地写入 ribbon）。
 *
 * 上边缘 = 基准高度 + 波形位移；下边缘 = 上边缘 + 厚度（跟着波形走，
 * 于是光幕像一条有厚度的帘子，而不是上下两条独立的曲线）。
 */
export function updateAuroraRibbon(
    ribbon: IAuroraRibbon,
    layer: IAuroraLayer,
    width: number,
    height: number,
    options: IAuroraRibbonOptions,
): IAuroraRibbon {
    const cols = ribbon.columns;
    if (cols === 0 || width <= 0 || height <= 0) {
        ribbon.minTop = 0;
        ribbon.maxBottom = 0;
        return ribbon;
    }

    const { time, detail, surge, amplitude, bandHeight } = options;
    // 上涌：节拍来的时候整幕往上抬一点
    const base = (layer.baseY - clamp(surge, 0, 1) * 0.14) * height;

    let minTop = Number.POSITIVE_INFINITY;
    let maxBottom = Number.NEGATIVE_INFINITY;

    for (let col = 0; col < cols; col++) {
        const u = cols > 1 ? col / (cols - 1) : 0;
        const wave = sampleAuroraWave(layer, u, time, detail);
        const top = base + wave * amplitude;
        const bottom = top + bandHeight;

        ribbon.tops[col] = top;
        ribbon.bottoms[col] = bottom;

        if (top < minTop) {
            minTop = top;
        }
        if (bottom > maxBottom) {
            maxBottom = bottom;
        }
    }

    ribbon.minTop = minTop;
    ribbon.maxBottom = maxBottom;
    return ribbon;
}

/**
 * 一步到位：分配缓冲 + 填数据。
 *
 * 效果本体用的是「复用缓冲」的两段式接口，这个函数留给单测和一次性调用。
 */
export function buildAuroraRibbon(
    layer: IAuroraLayer,
    columns: number,
    width: number,
    height: number,
    options: IAuroraRibbonOptions,
): IAuroraRibbon {
    const ribbon = createAuroraRibbon(columns);
    return updateAuroraRibbon(ribbon, layer, width, height, options);
}

/**
 * 把频谱分成「亮度 / 高度 / 细节」三路驱动。
 *
 * - 低频 → 整体亮度（极光的「发亮」感主要来自低频）
 * - 中频 → 光幕高度（人声/主旋律把帘子撑开）
 * - 高频 → 细节抖动（镲片让光幕边缘发毛）
 */
export function computeAuroraDrive(profile: Float32Array): IAuroraDrive {
    const bands = computeSpectrumBands(profile);
    return {
        brightness: clamp(bands.low * 1.4, 0, 1),
        height: clamp(bands.mid * 1.6, 0, 1),
        detail: clamp(bands.high * 1.8, 0, 1),
    };
}

/**
 * 每层光幕的不透明度。
 *
 * 越靠前的层越亮（像极光一层压一层地透出来）。
 *
 * **不能给太高**：光幕是好几层摞在一起的，透明度一高就糊成一片白，
 * 极光反而看不出形状。这里每一层压在 0.3~0.55 之间，
 * 几层叠起来也还在「透得出底色」的范围里。
 */
export function computeAuroraLayerAlpha(index: number, count: number): number {
    const layers = Math.max(1, Math.floor(count));
    const i = Math.min(Math.max(0, Math.floor(index)), layers - 1);
    const t = layers > 1 ? i / (layers - 1) : 0;
    return 0.3 + t * 0.25;
}

/**
 * 渐变的可视范围（画布坐标）。
 *
 * 光幕可能比画布还高（低频一顶就把帘子撑出屏幕外），
 * 渐变要是按整条光幕算，可见区域全都落在渐变最亮的那一头，
 * 画面就成了一片糊白。渐变范围要夹回画布里。
 */
export function resolveAuroraGradientRange(
    minTop: number,
    maxBottom: number,
    height: number,
): { top: number; bottom: number } {
    if (!Number.isFinite(height) || height <= 0) {
        return { top: 0, bottom: 1 };
    }
    const top = Math.min(Math.max(0, minTop), height);
    const bottom = Math.min(Math.max(maxBottom, top + 1), height);
    // 渐变两端不能重合，否则整条渐变退化成一种颜色
    return { top, bottom: Math.max(bottom, top + 1) };
}

/**
 * 算出画面该往哪儿挪、放大多少。
 *
 * 抖动幅度跟画布尺寸挂钩（不然小窗口抖得像地震、大窗口抖得看不见），
 * 时间参与相位计算，保证同一时刻的结果可复现。
 */
export function resolveAuroraTransform(
    width: number,
    height: number,
    shake: number,
    zoom: number,
    time: number,
): IAuroraTransform {
    const amount = clamp(shake, 0, 1);
    return {
        offsetX: Math.sin(time * 37.1) * amount * width * 0.012,
        offsetY: Math.cos(time * 29.7) * amount * height * 0.01,
        // 只允许推近，不允许缩小
        scale: Math.max(1, zoom),
    };
}
