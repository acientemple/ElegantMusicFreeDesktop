import { test } from "node:test";
import assert from "node:assert/strict";
import {
    binToHz,
    buildMelodyProfile,
    computeBands,
    computeCentroid,
    computeFlux,
    computeHarmonicRatio,
    computeRolloff,
    estimatePitch,
    findPeak,
    hzToBin,
} from "./pure.ts";

/** 造一个全零频谱 */
function emptySpectrum(size = 256): Uint8Array {
    return new Uint8Array(size);
}

/**
 * 造一个「基频 + 若干次谐波」的频谱。
 * 用 binToHz 反查落点，模拟真实分析器的对数分布。
 */
function harmonicSpectrum(
    f0: number,
    harmonics: number[],
    size = 256,
    amplitude = 220,
): Uint8Array {
    const spectrum = emptySpectrum(size);
    for (let h = 1; h <= harmonics.length; h++) {
        const bin = hzToBin(f0 * h, size);
        if (bin >= 0 && bin < size) {
            spectrum[bin] = Math.max(
                spectrum[bin],
                Math.round(amplitude / h),
            );
        }
    }
    return spectrum;
}

test("bin 与频率互相换算：首尾对齐且单调", () => {
    const size = 256;
    assert.equal(Math.round(binToHz(0, size)), 40);
    assert.equal(Math.round(binToHz(size - 1, size)), 16000);

    let previous = 0;
    for (let i = 0; i < size; i++) {
        const hz = binToHz(i, size);
        assert.ok(hz > previous, `bin ${i} 应当递增`);
        previous = hz;
    }

    // 往返
    for (const hz of [60, 220, 880, 4000]) {
        const bin = hzToBin(hz, size);
        const back = binToHz(bin, size);
        // 对数分布下往返误差在半音以内
        assert.ok(Math.abs(back - hz) / hz < 0.06, `${hz}Hz 往返得到 ${back}Hz`);
    }
});

test("谱心跟着能量重心走：低音重则偏左，高音重则偏右", () => {
    const low = emptySpectrum();
    low[hzToBin(80, 256)] = 255;

    const high = emptySpectrum();
    high[hzToBin(8000, 256)] = 255;

    assert.ok(computeCentroid(low) < 0.2);
    assert.ok(computeCentroid(high) > 0.8);
    assert.equal(computeCentroid(emptySpectrum()), 0);
});

test("谱滚降随能量往高频铺开而右移", () => {
    const concentrated = emptySpectrum();
    concentrated[hzToBin(100, 256)] = 255;

    const spread = emptySpectrum();
    for (const hz of [100, 500, 2000, 8000]) {
        spread[hzToBin(hz, 256)] = 200;
    }

    assert.ok(computeRolloff(concentrated) < computeRolloff(spread));
});

test("谱流量只认上升：没变化为 0，新能量涌入则跳高", () => {
    const previous = emptySpectrum();
    const same = emptySpectrum();
    assert.equal(computeFlux(same, previous), 0);

    const risen = emptySpectrum();
    for (let i = 0; i < 40; i++) {
        risen[i] = 255;
    }
    assert.ok(computeFlux(risen, previous) > 0);

    // 下降不算起音
    const fallen = emptySpectrum();
    for (let i = 0; i < 40; i++) {
        fallen[i] = 255;
    }
    assert.equal(computeFlux(previous, fallen), 0);

    // 没有上一帧时不产生流量
    assert.equal(computeFlux(risen, null), 0);
});

test("峰值定位到最响的频段，且不因单个尖峰而乱跳", () => {
    const spectrum = emptySpectrum();
    const targetBin = hzToBin(1000, 256);
    // 持续峰：真实乐音的峰会在相邻几个 bin 上都有能量
    spectrum[targetBin - 1] = 150;
    spectrum[targetBin] = 200;
    spectrum[targetBin + 1] = 140;
    // 一个更高但孤立的尖峰（噪声 / 混叠）
    spectrum[hzToBin(9000, 256)] = 255;

    const peak = findPeak(spectrum);
    assert.ok(peak.strength > 0);
    assert.ok(peak.position > 0);
    // 平滑后应落回真正的持续峰附近，而不是最亮的孤立尖峰
    assert.ok(
        Math.abs(peak.position - targetBin / 255) < 0.06,
        `峰位 ${peak.position} 偏离目标 ${targetBin / 255}`,
    );
});

test("基频估计能从谐波列里挑出正确的那个", () => {
    // A3 = 220Hz，带 1~5 次谐波
    const spectrum = harmonicSpectrum(220, [1, 2, 3, 4, 5]);
    const pitch = estimatePitch(spectrum);
    assert.ok(pitch > 0, "应当估出基频");
    assert.ok(
        Math.abs(pitch - 220) / 220 < 0.06,
        `估出 ${pitch}Hz，与 220Hz 偏差过大`,
    );
});

test("纯噪声估不出基频", () => {
    // 宽带噪声：每 bin 独立取值，没有整齐的谐波列。
    // 随机源取 LCG 的高位 —— 低位有短周期，会造出伪规律。
    const noise = emptySpectrum();
    let seed = 12345;
    for (let i = 0; i < 256; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        noise[i] = 40 + ((seed >> 16) % 60);
    }
    assert.equal(estimatePitch(noise), 0);
});

test("八度歧义不会把基频误判成低八度", () => {
    // 220Hz 的乐音在 110Hz 处没有能量 —— 子谐波候选必须被排除
    const spectrum = harmonicSpectrum(220, [1, 2, 3, 4, 5]);
    assert.ok(Math.abs(estimatePitch(spectrum) - 220) / 220 < 0.06);
});

test("谐波占比：谐波列整齐时占比高", () => {
    const rich = harmonicSpectrum(220, [1, 2, 3, 4, 5, 6]);
    const ratio = computeHarmonicRatio(rich, 220);
    assert.ok(ratio > 0.5, `谐波占比应偏高，实得 ${ratio}`);

    // 没有基频时无从谈起
    assert.equal(computeHarmonicRatio(rich, 0), 0);
});

test("三段能量：低频能量只会落进低频段", () => {
    const spectrum = emptySpectrum();
    spectrum[hzToBin(60, 256)] = 255;
    const bands = computeBands(spectrum);
    assert.ok(bands.low > 0.9);
    assert.ok(bands.mid < 0.05);
    assert.ok(bands.high < 0.05);
});

test("旋律特征包字段齐全，且起音需要明显的频谱涌入", () => {
    const spectrum = emptySpectrum();
    for (let i = 0; i < 30; i++) {
        spectrum[i] = 200;
    }
    const profile = buildMelodyProfile(spectrum, emptySpectrum());

    assert.ok(profile.centroid >= 0 && profile.centroid <= 1);
    assert.ok(profile.rolloff >= 0 && profile.rolloff <= 1);
    assert.ok(profile.flux > 0);
    assert.ok(profile.peakStrength > 0);
    assert.ok(profile.onset, "能量涌入应当被判定为起音");
    assert.ok(profile.onsetStrength > 0);
    assert.ok(profile.brightness >= 0 && profile.brightness <= 1);
});

test("安静段落不误报起音", () => {
    const quiet = emptySpectrum();
    quiet[hzToBin(80, 256)] = 20;
    const profile = buildMelodyProfile(quiet, quiet);
    assert.equal(profile.onset, false);
    assert.equal(profile.flux, 0);
});
