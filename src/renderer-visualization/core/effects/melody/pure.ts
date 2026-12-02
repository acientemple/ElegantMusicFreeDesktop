/**
 * 旋律特征 —— 把频谱读成「音乐在说什么」，而不只是「有多响」。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 为什么需要这一层：
 *
 * 只用 `level`（总能量）与 `beat`（节拍包络）的效果，本质上只知道
 * 「什么时候响一下」——画面于是像在按自己的节奏走，音乐换了曲子也没区别。
 * 真正跟着旋律走，需要的是**频谱的形状特征**：
 *
 * - **谱心（centroid）**：能量重心在哪个频率。低音厚、镲片亮，谱心就移动。
 * - **谱流量（flux）**：频谱变化的速度。有新音符进来就跳一下。
 * - **峰值位置**：此刻最响的是哪个频段 —— 旋律走到哪个音，画面就跟到哪。
 * - **谐波占比**：基频与整数倍的关系，决定音色是「厚」还是「空」。
 * - **音高（pitch）**：基频估计。
 * - **起音（onset）**：一个新音符开始的瞬间。
 *
 * 这些量都是**纯函数**，可以单测，也可以被多个效果共用 ——
 * 复制一份只会让两个效果对同一段音乐给出不同的解读。
 */

/** 频谱 bin 到频率的映射参数（与 analyzer 的 mapToLogBins 默认值一致） */
export interface ILogBinMapping {
    /** 最低映射频率，默认 40Hz */
    fMin?: number;
    /** 最高映射频率，默认 16000Hz */
    fMax?: number;
}

/** 旋律特征包 */
export interface IMelodyProfile {
    /** 谱心 0..1（0 = 能量全在最低频，1 = 全在最高频） */
    centroid: number;
    /** 谱滚降 0..1（累积能量到多少处，0..1） */
    rolloff: number;
    /** 谱流量 0..1：频谱上升的总量，新音符进来就跳高 */
    flux: number;
    /** 低频能量 0..1 */
    low: number;
    /** 中频能量 0..1 */
    mid: number;
    /** 高频能量 0..1 */
    high: number;
    /** 最强频段的位置 0..1（0 = 最低频） */
    peakPosition: number;
    /** 最强频段的强度 0..1 */
    peakStrength: number;
    /** 谐波能量占比 0..1：越高说明音色越「厚」 */
    harmonic: number;
    /** 估计基频 Hz（0 = 估不出来） */
    pitch: number;
    /** 明亮度 0..1：高频相对低频的比重 */
    brightness: number;
    /** 是否检测到起音（新音符开始） */
    onset: boolean;
    /** 起音强度 0..1 */
    onsetStrength: number;
}

/** 默认映射参数 */
const DEFAULT_FMIN = 40;
const DEFAULT_FMAX = 16000;

/** 人耳可听的基频范围（Hz） */
const PITCH_MIN = 55;
const PITCH_MAX = 1200;

/**
 * bin 序号 → 频率（Hz）。
 *
 * 频谱是对数分布的：第 i 个 bin 的中心频率 = fMin × (fMax/fMin)^(i/(N-1))。
 */
export function binToHz(
    index: number,
    count: number,
    options: ILogBinMapping = {},
): number {
    if (count <= 1) {
        return options.fMin ?? DEFAULT_FMIN;
    }
    const fMin = options.fMin ?? DEFAULT_FMIN;
    const fMax = options.fMax ?? DEFAULT_FMAX;
    const clamped = Math.max(0, Math.min(count - 1, index));
    const ratio = fMax / fMin;
    return fMin * Math.pow(ratio, clamped / (count - 1));
}

/** 频率（Hz）→ 最接近的 bin 序号 */
export function hzToBin(
    hz: number,
    count: number,
    options: ILogBinMapping = {},
): number {
    if (count <= 1) {
        return 0;
    }
    const fMin = options.fMin ?? DEFAULT_FMIN;
    const fMax = options.fMax ?? DEFAULT_FMAX;
    if (hz <= fMin) {
        return 0;
    }
    if (hz >= fMax) {
        return count - 1;
    }
    const ratio = fMax / fMin;
    return Math.round(
        (Math.log(hz / fMin) / Math.log(ratio)) * (count - 1),
    );
}

/**
 * 谱心：频谱能量的加权重心。
 *
 * 返回 0..1。这是「音色明亮度」的直接度量 ——
 * 低音厚、镲片亮的曲子，谱心会明显偏右。
 */
export function computeCentroid(
    frequency: Uint8Array,
    options: ILogBinMapping = {},
): number {
    if (!frequency || frequency.length === 0) {
        return 0;
    }
    let weighted = 0;
    let total = 0;
    for (let i = 0; i < frequency.length; i++) {
        const value = frequency[i];
        weighted += value * i;
        total += value;
    }
    if (total <= 0) {
        return 0;
    }
    return weighted / total / (frequency.length - 1);
}

/**
 * 谱滚降：累积能量达到总能量 `ratio` 时所在的 bin 位置（0..1）。
 *
 * 与谱心的区别：谱心是重心，滚降是「能量集中到多高为止」，
 * 后者更能体现低频被砍掉之后声音变亮的过程。
 */
export function computeRolloff(
    frequency: Uint8Array,
    ratio = 0.85,
    options: ILogBinMapping = {},
): number {
    if (!frequency || frequency.length === 0) {
        return 0;
    }
    let total = 0;
    for (let i = 0; i < frequency.length; i++) {
        total += frequency[i];
    }
    if (total <= 0) {
        return 0;
    }
    const threshold = total * Math.max(0, Math.min(1, ratio));
    let accumulated = 0;
    for (let i = 0; i < frequency.length; i++) {
        accumulated += frequency[i];
        if (accumulated >= threshold) {
            return i / (frequency.length - 1);
        }
    }
    return 1;
}

/**
 * 谱流量：频谱**上升**的总量。
 *
 * 只算上升（`cur > prev`）是有意的：能量衰减是音乐自然的一部分，
 * 而「有新的能量进来」才代表新音符 / 新打击。
 * 归一化到 0..1 需要一个参考量，这里用 bin 数量摊薄。
 */
export function computeFlux(
    current: Uint8Array,
    previous: Uint8Array | null,
): number {
    if (!current || current.length === 0) {
        return 0;
    }
    if (!previous || previous.length !== current.length) {
        return 0;
    }
    let rise = 0;
    for (let i = 0; i < current.length; i++) {
        const delta = current[i] - previous[i];
        if (delta > 0) {
            rise += delta;
        }
    }
    // 除以 255 再除以 bin 数：满屏齐涨才算 1
    return Math.min(1, rise / 255 / Math.max(1, current.length / 32));
}

/**
 * 找最强频段的位置与强度。
 *
 * 先做 5 点高斯平滑再取最大值：单个 bin 的尖峰多半是噪声或混叠，
 * 直接取最大值会让画面上的「焦点」随机乱跳。
 * 5 点窗口比 3 点更能压住孤立尖峰 —— 真实乐音的持续峰会在相邻几个 bin
 * 上都有能量，孤立的单 bin 高峰会被平滑掉。
 */
export function findPeak(
    frequency: Uint8Array,
): { position: number; strength: number } {
    if (!frequency || frequency.length === 0) {
        return { position: 0, strength: 0 };
    }
    const n = frequency.length;
    const weights = [1, 4, 6, 4, 1];
    let bestValue = 0;
    let bestIndex = 0;
    for (let i = 0; i < n; i++) {
        let sum = 0;
        let weightSum = 0;
        for (let k = -2; k <= 2; k++) {
            const j = i + k;
            if (j < 0 || j >= n) {
                continue;
            }
            sum += frequency[j] * weights[k + 2];
            weightSum += weights[k + 2];
        }
        const smoothed = weightSum > 0 ? sum / weightSum : 0;
        if (smoothed > bestValue) {
            bestValue = smoothed;
            bestIndex = i;
        }
    }
    return {
        position: bestIndex / Math.max(1, n - 1),
        strength: bestValue / 255,
    };
}

/**
 * 估计基频（Hz）。
 *
 * 做法：
 * 1. 找出若干个最强的局部峰（频率 + 强度）；
 * 2. 每个峰的频率除以 1..12 得到候选基频（真实的基频必然是某个峰的整数分之一）；
 * 3. 给每个候选打分：把它的各次谐波（2f, 3f, …）位置上能找到的能量加总；
 *    基频的谐波列最整齐，所以得分最高。
 *
 * 找不到就返回 0 ——「估不出来」本身也是有用的信息，效果据此降级。
 */
export function estimatePitch(
    frequency: Uint8Array,
    options: ILogBinMapping = {},
): number {
    if (!frequency || frequency.length < 8) {
        return 0;
    }

    // 1) 收集局部峰
    const peaks: { hz: number; strength: number }[] = [];
    for (let i = 1; i < frequency.length - 1; i++) {
        const value = frequency[i];
        if (value <= frequency[i - 1] || value < frequency[i + 1]) {
            continue;
        }
        if (value < 24) {
            continue;
        }
        peaks.push({
            hz: binToHz(i, frequency.length, options),
            strength: value / 255,
        });
    }
    if (peaks.length === 0) {
        return 0;
    }
    peaks.sort((a, b) => b.strength - a.strength);
    const top = peaks.slice(0, 6);

    // 2) 候选基频
    const candidates = new Map<number, number>();
    for (const peak of top) {
        for (let m = 1; m <= 12; m++) {
            const f = peak.hz / m;
            if (f < PITCH_MIN || f > PITCH_MAX) {
                continue;
            }
            // 量化到 1/12 半音，合并重复候选
            const key = Math.round(f * 12);
            candidates.set(key, f);
        }
    }
    if (candidates.size === 0) {
        return 0;
    }

    // 3) 给候选打分
    let bestPitch = 0;
    let bestScore = 0;
    for (const f of candidates.values()) {
        // **基频位置自身必须有能量**：真实乐音的基频一定在频谱里留下峰。
        // 这一条同时解决八度歧义 —— 220Hz 的乐音在 110Hz 处是没有能量的，
        // 子谐波候选因此被排除，不会把基频误判成低八度。
        const baseBin = hzToBin(f, frequency.length, options);
        if (baseBin < 0 || baseBin >= frequency.length) {
            continue;
        }
        if (frequency[baseBin] < 30) {
            continue;
        }

        let score = 0;
        /** 连续命中的谐波数：真实乐音的 1、2、3 次谐波必然连续出现 */
        let consecutive = 0;
        let bestConsecutive = 0;
        /** 命中的谐波里的最大能量 */
        let peakEnergy = 0;
        for (let h = 1; h <= 8; h++) {
            const bin = hzToBin(f * h, frequency.length, options);
            if (bin < 0 || bin >= frequency.length) {
                break;
            }
            // **只认局部峰**：真实乐音的谐波必然自己就是峰，
            // 而噪声恰好落在某个频率上的概率极低。
            // 若这里放宽成「邻域最大值」，任何噪声都能凑出一串假谐波。
            const left = frequency[Math.max(0, bin - 1)];
            const right = frequency[Math.min(frequency.length - 1, bin + 1)];
            if (frequency[bin] < left || frequency[bin] < right) {
                consecutive = 0;
                continue;
            }
            score += frequency[bin] / 255 / h;
            consecutive++;
            if (consecutive > bestConsecutive) {
                bestConsecutive = consecutive;
            }
            if (frequency[bin] > peakEnergy) {
                peakEnergy = frequency[bin];
            }
        }
        // **至少要连续命中 3 个谐波**才算一条真正的谐波列。
        //
        // 这一条是挡住噪声的关键：宽带噪声里每三个 bin 就有一个局部峰，
        // 「命中 4 个谐波」这种巧合并不罕见；但要求 1、2、3 次**连续**命中，
        // 概率就低到可以忽略 —— 而真实乐音的基频与二次、三次谐波
        // 恰恰是最强、最连续的一串。
        if (bestConsecutive < 3) {
            continue;
        }
        // **基频必须是自己这条谐波列里最强的那个**。
        // 真实乐音的能量随谐波次数递减（1/h 附近），基频通常最响；
        // 噪声里凑出来的「谐波列」则是随机起伏的，基频常常不是最大的那个。
        // 加上这一条之后，噪声几乎不可能同时满足「连续命中」与「基频最强」。
        if (frequency[baseBin] < peakEnergy) {
            continue;
        }
        // 偏好低音区：同样的得分下更低的基频更像真的
        score *= 1 + (PITCH_MAX - f) / (PITCH_MAX * 4);
        if (score > bestScore) {
            bestScore = score;
            bestPitch = f;
        }
    }

    // 谐波列太弱就当没估出来
    if (bestScore < 0.5) {
        return 0;
    }
    return bestPitch;
}

/**
 * 谐波能量占比：基频的各次谐波位置上的能量，占总能量多少。
 *
 * 占比高说明声音「厚」（基频明确、谐波列整齐）；
 * 占比低说明声音「空」或「噪」（鼓声、镲片、噪声）。
 */
export function computeHarmonicRatio(
    frequency: Uint8Array,
    pitch: number,
    options: ILogBinMapping = {},
): number {
    if (!frequency || frequency.length === 0 || pitch <= 0) {
        return 0;
    }
    let total = 0;
    for (let i = 0; i < frequency.length; i++) {
        total += frequency[i];
    }
    if (total <= 0) {
        return 0;
    }
    let harmonic = 0;
    for (let h = 1; h <= 8; h++) {
        const bin = hzToBin(pitch * h, frequency.length, options);
        if (bin < 0 || bin >= frequency.length) {
            break;
        }
        harmonic += Math.max(
            frequency[Math.max(0, bin - 1)],
            frequency[bin],
            frequency[Math.min(frequency.length - 1, bin + 1)],
        );
    }
    return Math.min(1, harmonic / total);
}

/** 三段能量 */
export interface IBandEnergies {
    low: number;
    mid: number;
    high: number;
}

/**
 * 三段能量（低 20% / 中 20%~70% / 高 70% 以后）。
 *
 * 分段按**对数频率**划：低频段窄但能量大。
 *
 * 用**段内峰值**而不是段内均值：均值会被「整段都是 0」的稀疏分布稀释
 * （真实音乐里绝大多数 bin 为 0，均值常只有 0.02~0.06），
 * 拿这种数值驱动画面，等于什么都没听见。
 * 峰值才反映「此刻这一段到底有多响」。
 */
export function computeBands(frequency: Uint8Array): IBandEnergies {
    if (!frequency || frequency.length === 0) {
        return { low: 0, mid: 0, high: 0 };
    }
    const total = frequency.length;
    const lowEnd = Math.min(total, Math.max(1, Math.floor(total * 0.2)));
    const midEnd = Math.min(total, Math.max(lowEnd, Math.floor(total * 0.7)));
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 0; i < total; i++) {
        const value = frequency[i];
        if (i < lowEnd) {
            low = Math.max(low, value);
        } else if (i < midEnd) {
            mid = Math.max(mid, value);
        } else {
            high = Math.max(high, value);
        }
    }
    return {
        low: low / 255,
        mid: mid / 255,
        high: high / 255,
    };
}

/**
 * 一次算齐所有旋律特征。
 *
 * @param frequency 当前帧频谱
 * @param previous  上一帧频谱（算谱流量与起音用），首帧传 null
 */
export function buildMelodyProfile(
    frequency: Uint8Array,
    previous: Uint8Array | null,
    options: ILogBinMapping = {},
): IMelodyProfile {
    const bands = computeBands(frequency);
    const peak = findPeak(frequency);
    const flux = computeFlux(frequency, previous);
    const pitch = estimatePitch(frequency, options);

    // 起音：谱流量明显高于安静段。持续的高流量是持续音，不是新音符，
    // 所以门槛定得偏高——只有「一下子涌进来」才算起音。
    const onset = flux > 0.16;

    const lowTotal = bands.low + 1e-6;

    return {
        centroid: computeCentroid(frequency, options),
        rolloff: computeRolloff(frequency, 0.85, options),
        flux,
        low: bands.low,
        mid: bands.mid,
        high: bands.high,
        peakPosition: peak.position,
        peakStrength: peak.strength,
        harmonic: computeHarmonicRatio(frequency, pitch, options),
        pitch,
        brightness: Math.min(1, bands.high / lowTotal),
        onset,
        onsetStrength: Math.min(1, flux),
    };
}
