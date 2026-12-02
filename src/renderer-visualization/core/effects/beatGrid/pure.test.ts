import { test } from "node:test";
import assert from "node:assert/strict";
import {
    GRID_COLUMNS,
    GRID_ROWS,
    gridCellAlpha,
    gridCellEnergy,
    gridCellScale,
    gridHotspot,
} from "./pure.ts";

test("每个格子对应一段频谱，能量取该段峰值", () => {
    const profile = new Float32Array(16);
    profile[0] = 1;
    const total = GRID_COLUMNS * GRID_ROWS;
    const first = gridCellEnergy(profile, 0, total);
    const last = gridCellEnergy(profile, total - 1, total);
    assert.ok(first > last, "低频所在的格子应当更亮");
});

test("空频谱给出零能量", () => {
    assert.equal(gridCellEnergy(new Float32Array(0), 0, 100), 0);
    assert.equal(gridCellEnergy(new Float32Array(16), 0, 0), 0);
});

test("格子的缩放随能量与节拍上升", () => {
    assert.ok(gridCellScale(1, 0) > gridCellScale(0.2, 0));
    assert.ok(gridCellScale(0.5, 1) > gridCellScale(0.5, 0));
    assert.ok(gridCellScale(0, 0) > 0, "格子不能缩成 0，否则整面墙会消失");
});

test("亮度可以与大小不同步：热区让格子发白", () => {
    const normal = gridCellAlpha(0.5, 0, 0);
    const hot = gridCellAlpha(0.5, 0, 1);
    assert.ok(hot > normal);
    assert.ok(gridCellAlpha(1, 1, 1) <= 1);
});

test("热区集中在低频侧", () => {
    const low = new Float32Array(32);
    low[0] = 1;
    const high = new Float32Array(32);
    high[31] = 1;
    const total = 100;
    assert.ok(
        gridHotspot(low, 0, total) > gridHotspot(high, total - 1, total),
        "低频处的热区应当更强",
    );
});

test("网格尺寸符合设定", () => {
    assert.equal(GRID_COLUMNS * GRID_ROWS, 180);
});
