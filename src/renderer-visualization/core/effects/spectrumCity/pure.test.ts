import { test } from "node:test";
import assert from "node:assert/strict";
import {
    antennaLength,
    buildingHeights,
    buildingWidth,
    CITY_BUILDINGS,
    windowBrightness,
} from "./pure.ts";

test("每栋楼的高度取对应频段的峰值", () => {
    const profile = new Float32Array(16);
    profile[0] = 1;
    const heights = buildingHeights(profile, 8);
    assert.equal(heights.length, 8);
    // 第一栋楼对应最低频，应当最高
    assert.ok(heights[0] > heights[7]);
    assert.ok(Math.abs(heights[0] - 1) < 1e-6);
});

test("空频谱给出平坦天际线", () => {
    const heights = buildingHeights(new Float32Array(0), 8);
    assert.equal(heights.length, 8);
    for (let i = 0; i < heights.length; i++) {
        assert.equal(heights[i], 0);
    }
});

test("楼宽按数量均分", () => {
    assert.equal(buildingWidth(960, 48), 20);
    assert.equal(buildingWidth(960, 0), 0);
});

test("窗格亮度随能量与节拍上升", () => {
    const dim = windowBrightness(0.1, 0, 0.5);
    const loud = windowBrightness(0.9, 0, 0.5);
    const pulsed = windowBrightness(0.1, 1, 1);
    assert.ok(loud > dim);
    assert.ok(pulsed > dim);
    assert.ok(windowBrightness(1, 1, 1) <= 1);
});

test("天线长度随楼高增加", () => {
    assert.ok(antennaLength(1, 40) > antennaLength(0, 40));
    assert.ok(antennaLength(0, 40) > 0);
});

test("默认楼数符合设定", () => {
    assert.equal(buildingHeights(new Float32Array(4)).length, CITY_BUILDINGS);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：每层窗数 4 / 层高 9", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.CITY_WINDOWS_PER_FLOOR, 4);
    assert.equal(m.CITY_FLOOR_HEIGHT, 9);
});
