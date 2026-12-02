import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildLissajousPoints,
    LISSAJOUS_MAX_DELAY,
    LISSAJOUS_MIN_DELAY,
    lissajousDelay,
} from "./pure.ts";

test("延迟量随谱流量增加", () => {
    assert.equal(lissajousDelay(0, 256), LISSAJOUS_MIN_DELAY);
    assert.ok(lissajousDelay(1, 256) > lissajousDelay(0.2, 256));
    assert.ok(lissajousDelay(1, 256) <= LISSAJOUS_MAX_DELAY);
});

test("延迟量不超过波形长度能承受的范围", () => {
    const delay = lissajousDelay(1, 64);
    assert.ok(delay <= Math.floor(64 / 4));
});

test("采样点被归一化到 -1..1", () => {
    const wave = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
        wave[i] = i < 128 ? 0 : 255;
    }
    const out = new Float32Array(64 * 2);
    const count = buildLissajousPoints(wave, 32, 64, 1, out);
    assert.equal(count, 64);
    for (let i = 0; i < count; i++) {
        assert.ok(out[i * 2] >= -1 && out[i * 2] <= 1);
        assert.ok(out[i * 2 + 1] >= -1 && out[i * 2 + 1] <= 1);
    }
});

test("空波形不产生采样点", () => {
    const out = new Float32Array(64 * 2);
    assert.equal(buildLissajousPoints(new Uint8Array(0), 10, 64, 1, out), 0);
});

test("静音波形给出居中的点", () => {
    const wave = new Uint8Array(256).fill(128);
    const out = new Float32Array(32 * 2);
    buildLissajousPoints(wave, 16, 32, 1, out);
    for (let i = 0; i < 32; i++) {
        assert.ok(Math.abs(out[i * 2]) < 1e-6);
        assert.ok(Math.abs(out[i * 2 + 1]) < 1e-6);
    }
});

test("延迟会改变图形：延迟为 0 与延迟很大时结果不同", () => {
    const wave = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
        wave[i] = Math.round(128 + 100 * Math.sin(i * 0.3));
    }
    const a = new Float32Array(32 * 2);
    const b = new Float32Array(32 * 2);
    buildLissajousPoints(wave, 1, 32, 1, a);
    buildLissajousPoints(wave, 96, 32, 1, b);
    // x 轴与延迟无关，所以要比 y 轴
    let differs = 0;
    for (let i = 0; i < 32; i++) {
        if (Math.abs(a[i * 2 + 1] - b[i * 2 + 1]) > 1e-6) {
            differs++;
        }
    }
    assert.ok(differs > 0, "不同的延迟应当给出不同的图形");
});
