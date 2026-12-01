/**
 * 可视化效果共用的纯逻辑。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 * 放在 shared/ 下是因为「频谱采样」「冲击脉冲」这种活儿好几个效果都要用，
 * 复制一份只会让两边的曲线对不上。
 */

/** 把数值夹在区间内 */
export function clamp(value: number, min: number, max: number): number {
    if (value < min) {
        return min;
    }
    if (value > max) {
        return max;
    }
    return value;
}

/** 低频在横向占的比重（>1 表示低频更宽） */
const SPECTRUM_BIAS = 1.6;

/**
 * 把频谱采样成「每列一个能量值」。
 *
 * - `frequency` 是 256 个**对数分布**的 bin（低频稀、高频密），
 *   所以横向位置用 `u^1.6` 偏置，让低频占更多宽度。
 * - 每个位置取左右各一个 bin 的最大值，避免采样点正好落在谷里。
 */
export function sampleSpectrumProfile(
    frequency: Uint8Array,
    cols: number,
    out?: Float32Array,
): Float32Array {
    const profile = out ?? new Float32Array(Math.max(0, cols));
    if (cols <= 0 || !frequency || frequency.length === 0) {
        return profile;
    }

    const binCount = frequency.length;
    for (let col = 0; col < cols; col++) {
        const u = cols > 1 ? col / (cols - 1) : 0;
        const center = Math.min(
            binCount - 1,
            Math.floor(Math.pow(u, SPECTRUM_BIAS) * binCount),
        );

        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = center + offset;
            if (bin >= 0 && bin < binCount) {
                const value = frequency[bin];
                if (value > peak) {
                    peak = value;
                }
            }
        }
        profile[col] = peak / 255;
    }
    return profile;
}

/* ------------------------------------------------------------------ *
 * 冲击机制
 * ------------------------------------------------------------------ */

/** 频谱三段能量 */
export interface ISpectrumBands {
    /** 低频（0~20% 频段） */
    low: number;
    /** 中频（20%~70%） */
    mid: number;
    /** 高频（70%~100%） */
    high: number;
}

/**
 * 把频谱剖面分成低/中/高三段能量。
 *
 * 分段比例是按**对数频率**划的：低频段窄一点但能量大，
 * 所以低频取前 20%、中频 20%~70%、高频 70% 以后。
 */
export function computeSpectrumBands(
    profile: Float32Array,
): ISpectrumBands {
    if (!profile || profile.length === 0) {
        return { low: 0, mid: 0, high: 0 };
    }
    const total = profile.length;
    const lowEnd = Math.min(total, Math.max(1, Math.floor(total * 0.2)));
    const midEnd = Math.min(total, Math.max(lowEnd, Math.floor(total * 0.7)));
    // 每一段的分母都至少是 1：剖面太短时（列数 < 3）会出现除零 / 负分母，
    // NaN 一路传到画布上会变成整片空白。
    const lowCount = Math.max(1, lowEnd);
    const midCount = Math.max(1, midEnd - lowEnd);
    const highCount = Math.max(1, total - midEnd);

    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 0; i < total; i++) {
        if (i < lowEnd) {
            low += profile[i];
        } else if (i < midEnd) {
            mid += profile[i];
        } else {
            high += profile[i];
        }
    }
    return {
        low: low / lowCount,
        mid: mid / midCount,
        high: high / highCount,
    };
}

/** 冲击状态 */
export interface IImpulseState {
    /** 节拍包络 0..1（衰减中） */
    pulse: number;
    /** 爆闪强度 0..1（衰减很快） */
    flash: number;
    /** 画面抖动强度 0..1 */
    shake: number;
    /** 画面推近系数：1 = 没冲击，越大越靠近观众 */
    zoom: number;
}

/** 冲击追踪器 */
export interface IImpulseTracker {
    /**
     * 推进一帧。
     *
     * @param beat 本帧的节拍包络 0..1
     * @param level 本帧的整体能量 0..1
     * @param dt 距上一帧的秒数
     */
    update(beat: number, level: number, dt: number): IImpulseState;
    /** 当前状态 */
    readonly state: IImpulseState;
}

/** 冲击追踪器的可调参数 */
export interface IImpulseOptions {
    /** 节拍包络的每帧衰减系数 */
    pulseDecay?: number;
    /** 爆闪的每帧衰减系数 */
    flashDecay?: number;
    /** 抖动的每帧衰减系数 */
    shakeDecay?: number;
    /** 节拍时画面推近多少 */
    zoomAmount?: number;
}

/**
 * 冲击追踪器：把节拍变成「亮度、尺度、位置」三个维度上的冲击。
 *
 * 关键在于**瞬间跳起 + 快速衰减**：
 * 节拍来的那一帧 flash / shake 直接拉满，之后每帧乘一个衰减系数掉下去。
 * 衰减系数按 60fps 归一化，所以掉帧时衰减速度不会跟着变慢。
 */
export function createImpulseTracker(
    options: IImpulseOptions = {},
): IImpulseTracker {
    const pulseDecay = options.pulseDecay ?? 0.86;
    const flashDecay = options.flashDecay ?? 0.78;
    const shakeDecay = options.shakeDecay ?? 0.82;
    const zoomAmount = options.zoomAmount ?? 0.14;

    const state: IImpulseState = {
        pulse: 0,
        flash: 0,
        shake: 0,
        zoom: 1,
    };

    return {
        get state() {
            return state;
        },
        update(beat: number, level: number, dt: number) {
            // 衰减按 60fps 归一化：帧率变了，衰减快慢不变
            const k = clamp(dt * 60, 0.2, 3);

            // 先把上一帧的余威衰减掉
            state.pulse *= Math.pow(pulseDecay, k);
            state.flash *= Math.pow(flashDecay, k);
            // 抖动里掺一点整体能量：安静的段落不该还在抖
            state.shake =
                state.shake * Math.pow(shakeDecay, k) + level * 0.02;

            // 再让节拍跳起来。
            // 顺序很重要：跳起**放在衰减之后**，节拍来的那一帧拿到的就是满值，
            // 冲击才够「炸」；反过来先衰减的话，峰值会被当帧削掉一截，
            // 听起来像闷响而不是爆点。
            if (beat > state.pulse) {
                state.pulse = beat;
                state.flash = Math.min(1, beat * 1.3);
                state.shake = Math.min(1, beat * 0.9);
            }

            state.zoom = 1 + state.pulse * zoomAmount;

            return state;
        },
    };
}
