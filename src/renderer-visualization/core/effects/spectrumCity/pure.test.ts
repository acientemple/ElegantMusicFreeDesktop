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
