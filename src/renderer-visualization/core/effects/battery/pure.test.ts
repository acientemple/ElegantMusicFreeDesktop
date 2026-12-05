import { test } from "node:test";
import assert from "node:assert/strict";
import {
    BATTERY_SURFACE_SAMPLES,
    batteryJitter,
    batterySurface,
} from "./pure.ts";

test("液面轮廓由频谱决定：不同频谱给出不同形状", () => {
    const low = new Float32Array(32);
    low[0] = 1;
    const high = new Float32Array(32);
    high[31] = 1;

    const lowSurface = batterySurface(low, 16, 0.2);
    const highSurface = batterySurface(high, 16, 0.2);

    assert.equal(lowSurface.length, 16);
    assert.ok(
        Math.abs(lowSurface[0] - highSurface[0]) > 1e-6,
        "低频重与高频重时液面形状应当不同",
    );
});

test("空频谱给出平坦液面", () => {
    const surface = batterySurface(new Float32Array(0), 12, 0.2);
    for (let i = 0; i < surface.length; i++) {
        assert.ok(Math.abs(surface[i]) < 1e-9);
    }
});

test("液面起伏幅度受限，不越界", () => {
    const profile = new Float32Array(32).fill(1);
    const surface = batterySurface(profile, 20, 0.5);
    for (let i = 0; i < surface.length; i++) {
        assert.ok(surface[i] >= -0.5 - 1e-9 && surface[i] <= 0.5 + 1e-9);
    }
});

test("采样点数量符合设定", () => {
    const surface = batterySurface(new Float32Array(8), BATTERY_SURFACE_SAMPLES);
    assert.equal(surface.length, BATTERY_SURFACE_SAMPLES);
});

test("抖动是确定性的：同样输入得到同样输出，且不会每帧乱跳", () => {
    const a = batteryJitter(1, 1.234);
    const b = batteryJitter(1, 1.234);
    assert.deepEqual(a, b, "同样的时间与节拍必须得到同样的抖动");

    // 相邻时刻的抖动应当接近（连续），而不是瞬间跳到别处。
    // 抖动最大幅度是 4（节拍拉满时），16ms 内变化不超过这个量级。
    const t1 = batteryJitter(1, 1.0);
    const t2 = batteryJitter(1, 1.016);
    assert.ok(Math.abs(t1.dx - t2.dx) < 2.5);
    assert.ok(Math.abs(t1.dy - t2.dy) < 2.5);
});

test("没有节拍时不抖", () => {
    const still = batteryJitter(0, 3.5);
    assert.ok(Math.abs(still.dx) < 1e-9);
    assert.ok(Math.abs(still.dy) < 1e-9);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：BATTERY_SURFACE_AMPLITUDE 是曲面振幅 0.12", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.BATTERY_SURFACE_AMPLITUDE, 0.12);
});
