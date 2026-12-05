import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createPitchTrail,
    pitchToOctaveFraction,
    pitchToY,
    pushPitch,
    readPitch,
    TRAIL_MAX_POINTS,
} from "./pure.ts";

test("写入的点能按新旧顺序读回", () => {
    const trail = createPitchTrail(8);
    pushPitch(trail, 100);
    pushPitch(trail, 200);
    assert.equal(readPitch(trail, 0), 200, "最新的应当先读到");
    assert.equal(readPitch(trail, 1), 100);
    assert.equal(readPitch(trail, 2), 0, "超出已有点数的读作 0");
});

test("缓冲满了以后覆盖最旧的点", () => {
    const trail = createPitchTrail(4);
    for (let i = 0; i < 10; i++) {
        pushPitch(trail, i + 1);
    }
    assert.equal(trail.count, 4);
    assert.equal(readPitch(trail, 0), 10);
    assert.equal(readPitch(trail, 3), 7);
});

test("没有音高时写入 0 作为断点", () => {
    const trail = createPitchTrail(8);
    pushPitch(trail, 0);
    pushPitch(trail, -50);
    assert.equal(readPitch(trail, 0), 0);
    assert.equal(readPitch(trail, 1), 0);
});

test("音高越高，纵坐标越靠上", () => {
    const low = pitchToY(110, 400);
    const high = pitchToY(880, 400);
    assert.ok(high < low, "高音应当在上方（y 更小）");
    assert.ok(low >= 0 && high <= 400);
});

test("没有音高时纵坐标为 -1（不画）", () => {
    assert.equal(pitchToY(0, 400), -1);
    assert.equal(pitchToY(-100, 400), -1);
});

test("超出范围的音高被夹在边界内", () => {
    assert.ok(pitchToY(20, 400) >= 0);
    assert.ok(pitchToY(20000, 400) <= 400);
});

test("八度位置单调递增", () => {
    const a = pitchToOctaveFraction(220);
    const b = pitchToOctaveFraction(440);
    assert.ok(b > a);
    assert.ok(a >= 0 && b <= 1);
});

test("默认容量符合设定", () => {
    assert.equal(createPitchTrail().capacity, TRAIL_MAX_POINTS);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：音高范围 55 / 1200", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.TRAIL_MIN_PITCH, 55);
    assert.equal(m.TRAIL_MAX_PITCH, 1200);
});
