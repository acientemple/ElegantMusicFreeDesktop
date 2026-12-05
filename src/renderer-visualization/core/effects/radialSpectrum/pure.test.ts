import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildRadialBars,
    RADIAL_BAR_COUNT,
    RADIAL_BAR_MIN_LENGTH,
    radialBarAngle,
    radialBarLength,
    updateRadialEnvelope,
} from "./pure.ts";

test("柱子数量固定，强度都在 0..1 之间", () => {
    const frequency = new Uint8Array(256).fill(200);
    const bars = buildRadialBars(frequency, RADIAL_BAR_COUNT);
    assert.equal(bars.length, RADIAL_BAR_COUNT);
    for (const value of bars) {
        assert.ok(value >= 0 && value <= 1);
    }
});

test("空频谱给出全零柱子", () => {
    const bars = buildRadialBars(new Uint8Array(0), 16);
    assert.equal(bars.length, 16);
    for (const value of bars) {
        assert.equal(value, 0);
    }
});

test("低频在环上占的角度更大", () => {
    // 只在最低的 bin 上有能量
    const frequency = new Uint8Array(256);
    frequency[0] = 255;
    const bars = buildRadialBars(frequency, RADIAL_BAR_COUNT);
    const firstStrong = bars.findIndex((value) => value > 0.2);
    // 低频集中在环的起始一侧，占的柱子数有限
    assert.ok(firstStrong >= 0 && firstStrong < RADIAL_BAR_COUNT / 3);
});

test("包络上升快、回落慢", () => {
    const current = new Float32Array(4);
    const target = new Float32Array(4).fill(1);
    updateRadialEnvelope(current, target);
    const afterRise = current[0];
    assert.ok(afterRise > 0 && afterRise < 1);

    const falling = new Float32Array(4).fill(1);
    const zero = new Float32Array(4);
    updateRadialEnvelope(falling, zero);
    // 回落比上升慢
    assert.ok(falling[0] > afterRise);
});

test("角度按索引均分一圈", () => {
    const count = 8;
    const first = radialBarAngle(0, count, 0);
    const second = radialBarAngle(1, count, 0);
    assert.ok(Math.abs(second - first - (Math.PI * 2) / count) < 1e-9);
    // 旋转量整体叠加
    assert.ok(Math.abs(radialBarAngle(0, count, 1) - (first + 1)) < 1e-9);
});

test("柱长有下限且不超过最大值", () => {
    assert.equal(radialBarLength(0, 100), RADIAL_BAR_MIN_LENGTH);
    assert.equal(radialBarLength(1, 100), RADIAL_BAR_MIN_LENGTH + 100);
    assert.ok(radialBarLength(2, 100) <= RADIAL_BAR_MIN_LENGTH + 100);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：包络 attack / release 常量", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.RADIAL_ATTACK, 0.34);
    assert.equal(m.RADIAL_RELEASE, 0.08);
});
