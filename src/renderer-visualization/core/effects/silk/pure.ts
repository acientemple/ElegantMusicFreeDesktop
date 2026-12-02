/**
 * 极光绸缎（silk）的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 */

/** 绸缎的层数 */
export const SILK_LAYER_COUNT = 5;
/** 一条绸缎横向切成多少片 */
export const SILK_SEGMENTS = 64;

/** 一条绸缎的固定参数 */
export interface ISilkLayer {
    /** 基础横向位置（0..1，相对画布宽度） */
    baseX: number;
    /** 摆动幅度（相对画布宽度） */
    sway: number;
    /** 摆动角频率 */
    frequency: number;
    /** 摆动相位 */
    phase: number;
    /** 绸缎基础半宽（相对画布宽度） */
    width: number;
    /** 色相偏移（度） */
    hueShift: number;
}

/** 一条绸缎在某时刻的形状 */
export interface ISilkGeometry {
    /** 每片（纵向切片）的中心 x（CSS 像素） */
    centers: Float32Array;
    /** 每片的半宽（CSS 像素） */
    halfWidths: Float32Array;
    /** 片数 */
    count: number;
}

/** 建一组绸缎 */
export function createSilkLayers(
    count: number = SILK_LAYER_COUNT,
): ISilkLayer[] {
    const capacity = Math.max(1, Math.floor(count));
    const layers: ISilkLayer[] = [];
    for (let i = 0; i < capacity; i++) {
        const u = capacity > 1 ? i / (capacity - 1) : 0;
        layers.push({
            baseX: 0.12 + u * 0.76,
            sway: 0.05 + (i % 2 === 0 ? 0.035 : -0.025),
            frequency: 0.35 + (i % 3) * 0.14,
            phase: i * 1.37,
            width: 0.045 + (i % 2) * 0.022,
            hueShift: (i - capacity / 2) * 26,
        });
    }
    return layers;
}

/**
 * 取出一条绸缎对应的「频谱雕塑」——每个纵向切片一个能量值。
 *
 * 每一层绸缎负责一段频段：最前面那层管最低频，最后面那层管最高频。
 * 同一层里**高度 ↔ 频率**：顶端是该频段的最高处，底端是该频段的最低处。
 *
 * 于是低频重的歌把前面的绸缎顶起来，高频重的歌让后面的绸缎飘起来 ——
 * 绸缎的轮廓就是频谱本身，而不是一条自己晃动的布。
 *
 * @param profile 频谱剖面（0..1）
 * @param layerIndex 第几层
 * @param layerCount 总层数
 * @param out 输出缓冲（长度 = count）
 * @param count 切片数
 */
export function sampleSilkSculpture(
    profile: Float32Array,
    layerIndex: number,
    layerCount: number,
    out: Float32Array,
    count: number,
): Float32Array {
    const length = profile?.length ?? 0;
    if (length === 0 || count <= 0) {
        out.fill(0);
        return out;
    }

    const layers = Math.max(1, layerCount);
    const bandStart = Math.floor((layerIndex / layers) * length);
    const bandEnd = Math.max(
        bandStart + 1,
        Math.floor(((layerIndex + 1) / layers) * length),
    );

    for (let i = 0; i < count; i++) {
        // v = 0 是顶端（该频段的最高频），v = 1 是底端（最低频）
        const v = i / Math.max(1, count - 1);
        const u = 1 - v;
        const column = bandStart + Math.floor(u * (bandEnd - bandStart));
        const index = Math.min(length - 1, Math.max(0, column));

        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = index + offset;
            if (bin >= 0 && bin < length && profile[bin] > peak) {
                peak = profile[bin];
            }
        }
        out[i] = peak;
    }
    return out;
}

/**
 * 算出某条绸缎在某时刻的形状。
 *
 * 绸缎是**竖着**垂下来的：每一片（纵向切片）有自己的中心 x 与半宽，
 * 两者都随高度和时间变化 —— 于是绸缎看上去在飘，而不是一块硬板。
 *
 * 形状由三样东西决定：
 * - `sculpture`：频谱塑形，每一片往哪边鼓、鼓多少；
 * - `swayEnergy`：低频能量，决定摆动的幅度；
 * - `widthEnergy`：中频能量，决定绸缎的宽窄。
 *
 * @param layer 绸缎参数
 * @param time 时间（秒）
 * @param swayEnergy 摆动能量 0..1（低频）
 * @param widthEnergy 宽度能量 0..1（中频）
 * @param canvasWidth 画布宽度（CSS 像素）
 * @param segments 切片数
 * @param sculpture 频谱塑形（每片一个能量值），不给则不塑形
 */
export function buildSilkGeometry(
    layer: ISilkLayer,
    time: number,
    swayEnergy: number,
    widthEnergy: number,
    canvasWidth: number,
    segments: number = SILK_SEGMENTS,
    sculpture?: Float32Array,
): ISilkGeometry {
    const count = Math.max(2, Math.floor(segments));
    const centers = new Float32Array(count);
    const halfWidths = new Float32Array(count);

    // 摆幅下限压得很低：安静时绸缎几乎是垂着的，不该自己晃。
    const swayAmplitude = layer.sway * canvasWidth * (0.06 + swayEnergy * 1.6);
    const baseWidth = layer.width * canvasWidth * (0.55 + widthEnergy * 1.15);
    // 频谱把绸缎顶出去的最大距离（相对画布宽度）
    const sculptAmount = canvasWidth * 0.085;

    for (let i = 0; i < count; i++) {
        // v 是纵向位置 0..1
        const v = i / (count - 1);
        const sculpt =
            sculpture && i < sculpture.length ? sculpture[i] : 0;

        // 沿高度传播的波动 + 整体摆动
        const wave =
            Math.sin(v * 5.2 + time * layer.frequency * 2.4 + layer.phase) * 0.6 +
            Math.sin(v * 9.7 - time * layer.frequency * 1.6 + layer.phase * 1.7) * 0.4;

        const centerX =
            layer.baseX * canvasWidth +
            wave * swayAmplitude +
            Math.sin(time * layer.frequency + layer.phase) * swayAmplitude * 0.45 +
            // 频谱塑形：哪个频段响，绸缎就在那一段被顶出去
            sculpt * sculptAmount;

        // 半宽也跟着起伏：绸缎被风鼓起来时宽，收紧时窄。
        // 起伏幅度同样由能量决定 —— 安静时宽度基本不变。
        const halfWidth =
            baseWidth *
            (0.62 +
                0.38 *
                    Math.sin(v * 4.1 + time * 1.3 + layer.phase * 2.1) *
                    (0.15 + widthEnergy * 1.2)) *
            (0.85 + widthEnergy * 0.3) *
            (0.86 + sculpt * 0.9);

        centers[i] = centerX;
        halfWidths[i] = Math.max(0.5, halfWidth);
    }

    return { centers, halfWidths, count };
}

/**
 * 绸缎上某一片的「褶皱相位」。
 *
 * 褶皱是缎面的高光带：相位决定高光落在片上的哪个位置，
 * 亮的一侧和暗的一侧交替，才像绸子而不像塑料片。
 */
export function silkFoldPhase(v: number, time: number, layerPhase: number): number {
    return v * 7.4 + time * 1.7 + layerPhase;
}

/**
 * 褶皱的亮度系数 0..1。
 *
 * @param contrast 明暗对比度 0..1。
 *   0 = 整条褶皱是一片均匀的暗（没有任何「高光在动」这回事）；
 *   1 = 完整的明暗交替。
 *   对比度由音乐能量决定 —— 安静时褶皱凝固，音乐起来高光才跑起来。
 */
export function silkFoldBrightness(phase: number, contrast: number = 1): number {
    const c = contrast < 0 ? 0 : contrast > 1 ? 1 : contrast;
    return 0.5 + 0.5 * c * Math.sin(phase);
}
