import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildRoseRing,
    ROSE_MAX_RINGS,
    ROSE_MIN_RINGS,
    roseRadius,
    roseRingCount,
} from "./pure.ts";

test("圈数随能量增加", () => {
    assert.equal(roseRingCount(0), ROSE_MIN_RINGS);
    assert.equal(roseRingCount(1), ROSE_MAX_RINGS);
    assert.ok(roseRingCount(0.8) >= roseRingCount(0.2));
});

test("半径随角度对应的频段能量变化", () => {
    const profile = new Float32Array(16);
    profile[0] = 1;
    const base = 100;

    // 角度 0 对应频谱起点（低频），半径应当被撑大
    const loud = roseRadius(profile, 0, 0, 16, base);
    // 角度 π 对应频谱中段（这里是空的），半径应当小
    const quiet = roseRadius(profile, Math.PI, 0, 16, base);
    assert.ok(loud > quiet);
});

test("相位错开会让半径取到不同的频段", () => {
    const profile = new Float32Array(16);
    profile[8] = 1;
    const a = roseRadius(profile, 0, 0, 16, 100);
    // 错开半圈：取到频谱的另一半
    const b = roseRadius(profile, 0, Math.PI, 16, 100);
    assert.ok(Math.abs(a - b) > 1e-6, "错开半圈应当取到另一段频谱");
});

test("没有声音时也保留底径，不缩成一个点", () => {
    const radius = roseRadius(new Float32Array(0), 0, 0, 16, 100);
    assert.ok(radius > 0);
});

test("生成的一圈点数正确且半径落在合理范围", () => {
    const profile = new Float32Array(32).fill(0.5);
    const out = new Float32Array(64 * 2);
    const count = buildRoseRing(profile, 0, 0, 100, 0.75, out);
    assert.equal(count, 64);
    for (let i = 0; i < count; i++) {
        const radius = Math.hypot(out[i * 2], out[i * 2 + 1]);
        assert.ok(radius >= 100 * 0.25 - 1e-6);
        assert.ok(radius <= 100 * 1.01);
    }
});

test("增益为 0 时半径不随音乐变化", () => {
    const loud = new Float32Array(16).fill(1);
    const quiet = new Float32Array(16);
    const a = roseRadius(loud, 0.3, 0, 16, 100, 0);
    const b = roseRadius(quiet, 0.3, 0, 16, 100, 0);
    assert.ok(Math.abs(a - b) < 1e-9);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：玫瑰线采样数 256", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.ROSE_SAMPLES, 256);
});
