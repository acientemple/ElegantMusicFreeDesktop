import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FIREWORK_MAX_SPARKS,
    FIREWORK_MIN_SPARKS,
    planExplosion,
    smoothPeakPosition,
    sparkVelocity,
} from "./pure.ts";

test("炸点横坐标跟着最响的频段走", () => {
    const left = planExplosion(0.1, 0.5, 0.5, 0.5, 0.5);
    const right = planExplosion(0.9, 0.5, 0.5, 0.5, 0.5);
    assert.ok(right.x > left.x, "高音亮时炸点应当更靠右");

    // 炸点不会跑到画面外
    const extreme = planExplosion(0, 0.5, 0.5, 0.5, 0.5);
    assert.ok(extreme.x >= 0 && extreme.x <= 1);
});

test("中频越强炸得越靠上", () => {
    const quiet = planExplosion(0.5, 0.5, 0.1, 0.5, 0.5);
    const loud = planExplosion(0.5, 0.5, 0.9, 0.5, 0.5);
    assert.ok(loud.y < quiet.y, "中频更强时炸点应当更高");
});

test("粒子数由低频决定，低频越猛炸得越满", () => {
    const soft = planExplosion(0.5, 0, 0.5, 0.5, 0.5);
    const heavy = planExplosion(0.5, 1, 0.5, 0.5, 0.5);
    assert.equal(soft.count, FIREWORK_MIN_SPARKS);
    assert.equal(heavy.count, FIREWORK_MAX_SPARKS);
    assert.ok(heavy.count > soft.count);
});

test("初速由高频决定", () => {
    const dull = planExplosion(0.5, 0.5, 0.5, 0, 0.5);
    const bright = planExplosion(0.5, 0.5, 0.5, 1, 0.5);
    assert.ok(bright.speed > dull.speed);
});

test("音色越亮色相越偏冷", () => {
    const warm = planExplosion(0.5, 0.5, 0.5, 0.5, 0);
    const cold = planExplosion(0.5, 0.5, 0.5, 0.5, 1);
    assert.ok(cold.hue > warm.hue);
});

test("峰值位置平滑后是渐进移动而非跳变", () => {
    const smoothed = smoothPeakPosition(0.2, 0.8, 1 / 60, 3.5);
    assert.ok(smoothed > 0.2 && smoothed < 0.8, "应当只朝目标挪一小步");

    // 连续平滑许多帧应当逐渐逼近目标
    let value = 0.2;
    for (let i = 0; i < 200; i++) {
        value = smoothPeakPosition(value, 0.8, 1 / 60, 3.5);
    }
    assert.ok(Math.abs(value - 0.8) < 0.02, `应收敛到目标，实得 ${value}`);

    // 首帧直接取当前值
    assert.equal(smoothPeakPosition(0, 0.42, 1 / 60), 0.42);
});

test("速度分量由角度与速度确定", () => {
    const right = sparkVelocity(0, 100);
    assert.ok(Math.abs(right.vx - 100) < 1e-6);
    assert.ok(Math.abs(right.vy) < 1e-6);

    const down = sparkVelocity(Math.PI / 2, 100);
    assert.ok(Math.abs(down.vx) < 1e-6);
    assert.ok(Math.abs(down.vy - 100) < 1e-6);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：火花速度上下界 70 / 230", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.FIREWORK_MIN_SPEED, 70);
    assert.equal(m.FIREWORK_MAX_SPEED, 230);
    assert.ok(m.FIREWORK_MIN_SPEED < m.FIREWORK_MAX_SPEED);
});
