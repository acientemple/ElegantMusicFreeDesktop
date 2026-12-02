import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildRibbonPath,
    mirrorY,
    RIBBON_COUNT,
    RIBBON_SEGMENTS,
    sampleWaveform,
} from "./pure.ts";

test("采样点数固定，取值落在 -1..1", () => {
    const waveform = new Uint8Array(256).fill(128);
    const samples = sampleWaveform(waveform, RIBBON_SEGMENTS);
    assert.equal(samples.length, RIBBON_SEGMENTS);
    for (const value of samples) {
        assert.ok(value >= -1 && value <= 1);
    }
});

test("静音波形采样后贴着中线", () => {
    const waveform = new Uint8Array(256).fill(128);
    const samples = sampleWaveform(waveform, 32);
    for (const value of samples) {
        assert.ok(Math.abs(value) < 1e-6);
    }
});

test("满量程波形采样后到达上下限", () => {
    const waveform = new Uint8Array(256);
    waveform.fill(255);
    const samples = sampleWaveform(waveform, 32);
    // 波形以 128 为静音中心，255 对应 127/128 —— 字节量程到不了 ±1
    for (const value of samples) {
        assert.ok(Math.abs(value - 127 / 128) < 1e-6);
    }
});

test("采样不会回绕到缓冲开头", () => {
    // 前半段 0、后半段 255：不带相位偏移时，采样必须一路单调
    const waveform = new Uint8Array(256);
    for (let i = 0; i < waveform.length; i++) {
        waveform[i] = i < 128 ? 0 : 255;
    }
    const samples = sampleWaveform(waveform, 16, 0);
    for (let i = 1; i < samples.length; i++) {
        assert.ok(samples[i] >= samples[i - 1]);
    }
});

test("相位偏移会取到波形的不同位置", () => {
    const waveform = new Uint8Array(256);
    for (let i = 0; i < waveform.length; i++) {
        waveform[i] = i < 128 ? 0 : 255;
    }
    const first = sampleWaveform(waveform, 16, 0);
    const shifted = sampleWaveform(waveform, 16, 0.5);
    let different = false;
    for (let i = 0; i < first.length; i++) {
        if (Math.abs(first[i] - shifted[i]) > 1e-6) {
            different = true;
            break;
        }
    }
    assert.ok(different);
});

test("绸带有厚度，上下缘都跟着波形走", () => {
    const samples = new Float32Array(4).fill(0.5);
    const path = buildRibbonPath(samples, 100, 50, 4);
    assert.equal(path.count, 4);
    for (let i = 0; i < path.count; i++) {
        assert.ok(Math.abs(path.bottom[i] - path.top[i] - 4) < 1e-5);
        // 波形为正 → 上缘在基线之上
        assert.ok(path.top[i] < 100);
    }
});

test("倒影关于基线对称", () => {
    assert.equal(mirrorY(80, 100), 120);
    assert.equal(mirrorY(100, 100), 100);
});

test("绸带条数固定", () => {
    assert.equal(RIBBON_COUNT, 5);
});
