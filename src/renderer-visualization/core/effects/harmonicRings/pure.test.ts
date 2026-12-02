import { test } from "node:test";
import assert from "node:assert/strict";
import {
    harmonicRingAlpha,
    harmonicRingCount,
    harmonicRingFrequencies,
    harmonicRingRadiusRatio,
    HARMONIC_MAX_RINGS,
} from "./pure.ts";

test("各次谐波的频率是基频的整数倍", () => {
    const frequencies = harmonicRingFrequencies(220, 4);
    assert.equal(frequencies.length, 4);
    assert.deepEqual(frequencies, [220, 440, 660, 880]);
});

test("没有音高时不产生谐波", () => {
    assert.equal(harmonicRingFrequencies(0, 4).length, 0);
    assert.equal(harmonicRingFrequencies(-10, 4).length, 0);
});

test("圈数：谐波占比越高圈数越多，没有音高时退回三圈", () => {
    assert.equal(harmonicRingCount(0.5, false), 3);
    assert.ok(harmonicRingCount(0.9, true) > harmonicRingCount(0.2, true));
    assert.ok(harmonicRingCount(1, true) <= HARMONIC_MAX_RINGS);
});

test("高次谐波画在更外面", () => {
    assert.equal(harmonicRingRadiusRatio(0, 5), 0);
    assert.ok(harmonicRingRadiusRatio(4, 5) > harmonicRingRadiusRatio(1, 5));
    assert.equal(harmonicRingRadiusRatio(0, 1), 0);
});

test("环亮度随能量与谐波占比上升", () => {
    const dim = harmonicRingAlpha(0.2, 0.2);
    const loud = harmonicRingAlpha(0.9, 0.9);
    assert.ok(loud > dim);
    assert.ok(harmonicRingAlpha(1, 1) <= 1);
});
