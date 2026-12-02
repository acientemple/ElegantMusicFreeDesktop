import { test } from "node:test";
import assert from "node:assert/strict";
import {
    clamp,
    computeSpectrumBands,
    createImpulseTracker,
    sampleSpectrumProfile,
    spectrumPeakColumn,
    spectrumPeakValue,
    spectrumRingRadii,
} from "./pure.ts";

test("clamp 把数值夹在区间内", () => {
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(-3, 0, 10), 0);
    assert.equal(clamp(30, 0, 10), 10);
});

test("频谱采样返回每列一个 0..1 的能量", () => {
    const frequency = new Uint8Array(256);
    frequency[10] = 255;
    const profile = sampleSpectrumProfile(frequency, 16);
    assert.equal(profile.length, 16);
    for (const value of profile) {
        assert.ok(value >= 0 && value <= 1);
    }
    assert.ok(Math.max(...profile) > 0.9);
});

test("低频落在横向偏左（u^1.6 偏置）", () => {
    const frequency = new Uint8Array(256);
    frequency[10] = 255;
    const profile = sampleSpectrumProfile(frequency, 16);
    const peakColumn = profile.indexOf(Math.max(...profile));
    assert.ok(peakColumn >= 0);
    assert.ok(peakColumn < 8, "低频应当落在横向偏左");
});

test("频谱采样取邻域最大值，不会正好落在谷里", () => {
    const frequency = new Uint8Array(256);
    frequency[5] = 200;
    const profile = sampleSpectrumProfile(frequency, 32);
    assert.ok(Math.max(...profile) > 0.7);
});

test("空频谱采样出全 0", () => {
    const profile = sampleSpectrumProfile(new Uint8Array(0), 16);
    assert.equal(profile.length, 16);
    assert.ok([...profile].every((v) => v === 0));
});

test("频谱采样的列数为 0 时返回空数组", () => {
    const profile = sampleSpectrumProfile(new Uint8Array(256), 0);
    assert.equal(profile.length, 0);
});

test("采样结果可以写进调用方给的缓冲", () => {
    const out = new Float32Array(8);
    const profile = sampleSpectrumProfile(new Uint8Array(256), 8, out);
    assert.equal(profile, out);
});

/* ------------------------------------------------------------------ *
 * 频谱分段
 * ------------------------------------------------------------------ */

test("频谱分段：低频能量落在 low 段", () => {
    const profile = new Float32Array(10);
    profile[0] = 1;
    profile[1] = 1;
    const bands = computeSpectrumBands(profile);
    assert.ok(bands.low > 0);
    assert.equal(bands.mid, 0);
    assert.equal(bands.high, 0);
});

test("频谱分段：高频能量落在 high 段", () => {
    const profile = new Float32Array(10);
    profile[9] = 1;
    const bands = computeSpectrumBands(profile);
    assert.equal(bands.low, 0);
    assert.equal(bands.mid, 0);
    assert.ok(bands.high > 0);
});

test("频谱分段：空剖面返回全 0", () => {
    const bands = computeSpectrumBands(new Float32Array(0));
    assert.deepEqual(bands, { low: 0, mid: 0, high: 0 });
});

test("频谱分段：剖面太短也不会算出 NaN", () => {
    for (const length of [1, 2, 3, 4]) {
        const profile = new Float32Array(length).fill(0.5);
        const bands = computeSpectrumBands(profile);
        for (const value of [bands.low, bands.mid, bands.high]) {
            assert.ok(
                Number.isFinite(value),
                `长度为 ${length} 时算出了非有限值：${value}`,
            );
        }
    }
});

/* ------------------------------------------------------------------ *
 * 频谱的位置与形状
 * ------------------------------------------------------------------ */

test("频谱峰值列指向能量最大的那一列", () => {
    const profile = new Float32Array(64);
    profile[40] = 0.9;
    assert.equal(spectrumPeakColumn(profile), 40);
    assert.ok(Math.abs(spectrumPeakValue(profile) - 0.9) < 1e-6);
});

test("空频谱没有峰值列", () => {
    assert.equal(spectrumPeakColumn(new Float32Array(0)), -1);
    assert.equal(spectrumPeakValue(new Float32Array(0)), 0);
});

/**
 * 峰值列的用处是「谁在响谁那里就动」。
 *
 * 低频重的谱型与高频重的谱型，峰值列必须落在不同的地方，
 * 否则效果按峰值定位的设计就废了。
 */
test("低频谱与高频谱的峰值列不同", () => {
    const low = new Float32Array(64);
    low[6] = 1;
    const high = new Float32Array(64);
    high[48] = 1;
    assert.notEqual(spectrumPeakColumn(low), spectrumPeakColumn(high));
});

test("频谱咬环：没有能量时是正圆，有能量时鼓出去", () => {
    const empty = spectrumRingRadii(new Float32Array(64), 100, 32, 0.75);
    const loud = spectrumRingRadii(new Float32Array(64).fill(1), 100, 32, 0.75);
    for (const radius of empty) {
        assert.ok(Math.abs(radius - 100) < 1e-5);
    }
    for (const radius of loud) {
        assert.ok(radius > 100);
    }
});

test("频谱咬环：细分数不够时也会兜住", () => {
    const radii = spectrumRingRadii(new Float32Array(64), 100, 1, 0.75);
    assert.ok(radii.length >= 3);
});

test("频谱咬环：空频谱返回一圈等半径", () => {
    const radii = spectrumRingRadii(new Float32Array(0), 100, 16, 0.75);
    assert.equal(radii.length, 16);
    for (const radius of radii) {
        assert.ok(Math.abs(radius - 100) < 1e-5);
    }
});

/**
 * 偏置指数决定「横向位置 ↔ 频率」的映射方式。
 *
 * 横向频谱图用 1.6（低频占更多宽度）；
 * 圆形/球面布局必须用 1（在对数频率上等距），
 * 否则半边球面只对应几百赫兹，真正会动的方向只剩一小块。
 */
test("偏置取 1 时每一列在对数频率上等距", () => {
    const frequency = new Uint8Array(256);
    frequency[128] = 255;
    const biased = sampleSpectrumProfile(frequency, 256);
    const linear = sampleSpectrumProfile(frequency, 256, undefined, 1);
    assert.ok(
        linear.indexOf(Math.max(...linear)) > 120,
        `线性映射下峰值应当落在中间偏右，实得 ${linear.indexOf(Math.max(...linear))}`,
    );
    assert.ok(
        biased.indexOf(Math.max(...biased)) > linear.indexOf(Math.max(...linear)),
        "u^1.6 偏置会把峰值往左推",
    );
});

/* ------------------------------------------------------------------ *
 * 冲击脉冲
 * ------------------------------------------------------------------ */

test("冲击追踪器：初始状态没有冲击", () => {
    const tracker = createImpulseTracker();
    const state = tracker.update(0, 0, 1 / 60);
    assert.equal(state.pulse, 0);
    assert.equal(state.flash, 0);
    assert.equal(state.shake, 0);
    assert.equal(state.zoom, 1);
});

test("冲击追踪器：节拍一来，亮度/抖动/推近同时跳起", () => {
    const tracker = createImpulseTracker({ zoomAmount: 0.2 });
    const state = tracker.update(0.9, 0.5, 1 / 60);
    assert.ok(state.pulse > 0.8, "节拍包络应当立刻跳起来");
    assert.ok(state.flash > 0.8, "爆闪应当立刻跳起来");
    assert.ok(state.shake > 0.5, "抖动应当立刻跳起来");
    assert.ok(state.zoom > 1.1, "画面应当被推近");
});

test("冲击追踪器：冲击会快速衰减回安静状态", () => {
    const tracker = createImpulseTracker();
    tracker.update(1, 0.5, 1 / 60);
    let state = tracker.state;
    for (let i = 0; i < 60; i++) {
        state = tracker.update(0, 0, 1 / 60);
    }
    assert.ok(state.pulse < 0.05, "一分钟（60 帧）后应当基本衰减干净");
    assert.ok(state.flash < 0.05);
    assert.ok(state.zoom < 1.01, "画面应当回到原位");
});

test("冲击追踪器：衰减按 60fps 归一化，掉帧时衰减速度不变", () => {
    const fast = createImpulseTracker();
    const slow = createImpulseTracker();
    // 同样的总时长（1/12 秒），但切成不同数量的帧：
    // fast 跑 5 帧（每帧 k=1），slow 跑 3 帧（每帧 k=2）。
    // 两边都是 1 个节拍帧 + 4 份衰减，衰减指数相同，结果应当完全一致 ——
    // 掉帧不该让冲击拖得更久。
    fast.update(1, 0, 1 / 60);
    fast.update(0, 0, 1 / 60);
    fast.update(0, 0, 1 / 60);
    fast.update(0, 0, 1 / 60);
    const fastState = fast.update(0, 0, 1 / 60);

    slow.update(1, 0, 1 / 30);
    slow.update(0, 0, 1 / 30);
    const slowState = slow.update(0, 0, 1 / 30);

    assert.ok(
        Math.abs(fastState.pulse - slowState.pulse) < 1e-6,
        `同样的时长应当衰减到同样的程度：${fastState.pulse} vs ${slowState.pulse}`,
    );
});

test("冲击追踪器：安静段落里抖动会慢慢消下去", () => {
    const tracker = createImpulseTracker();
    tracker.update(1, 0.5, 1 / 60);
    let state = tracker.state;
    for (let i = 0; i < 30; i++) {
        state = tracker.update(0, 0, 1 / 60);
    }
    assert.ok(state.shake < 0.05, "没有节拍时抖动应当停下来");
});
