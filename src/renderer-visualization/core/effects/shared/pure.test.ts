import { test } from "node:test";
import assert from "node:assert/strict";
import { clamp, sampleSpectrumProfile } from "./pure.ts";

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
