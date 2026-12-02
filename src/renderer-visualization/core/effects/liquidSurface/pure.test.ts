import { test } from "node:test";
import assert from "node:assert/strict";
import {
    surfaceHeight,
    surfaceLift,
    surfaceProject,
    SURFACE_COLUMNS,
    SURFACE_ROWS,
} from "./pure.ts";

test("顶点高度由频谱决定", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    assert.ok(surfaceHeight(profile, 0, 32, 0) > 0.9);
    // 高频那一侧没有能量
    assert.ok(surfaceHeight(profile, 31, 32, 0) < 0.1);
});

test("远处的高度被透视压扁", () => {
    const profile = new Float32Array(8).fill(1);
    const near = surfaceHeight(profile, 0, 8, 0);
    const far = surfaceHeight(profile, 0, 8, 1);
    assert.ok(far < near);
});

test("空频谱给出平坦液面", () => {
    assert.equal(surfaceHeight(new Float32Array(0), 0, 8, 0), 0);
});

test("投影：远处的行靠近地平线，横向更窄", () => {
    const near = surfaceProject(0, 10, 0, 10, 800, 600);
    const far = surfaceProject(0, 10, 9, 10, 800, 600);
    assert.ok(far.y < near.y, "远处应当更靠近地平线（y 更小）");

    const nearLeft = surfaceProject(0, 10, 0, 10, 800, 600);
    const nearRight = surfaceProject(9, 10, 0, 10, 800, 600);
    const nearSpan = nearRight.x - nearLeft.x;
    const farLeft = surfaceProject(0, 10, 9, 10, 800, 600);
    const farRight = surfaceProject(9, 10, 9, 10, 800, 600);
    const farSpan = farRight.x - farLeft.x;
    assert.ok(farSpan < nearSpan, "远处的横向跨度应当更窄");
});

test("左右两端对称地分布在中心两侧", () => {
    const left = surfaceProject(0, 11, 0, 10, 800, 600);
    const right = surfaceProject(10, 11, 0, 10, 800, 600);
    assert.ok(Math.abs((400 - left.x) - (right.x - 400)) < 1e-6);
});

test("抬升量随高度与透视变化", () => {
    assert.ok(surfaceLift(1, 0, 100) > surfaceLift(0.5, 0, 100));
    assert.ok(surfaceLift(1, 0, 100) > surfaceLift(1, 1, 100));
});

test("默认网格尺寸符合设定", () => {
    assert.equal(SURFACE_ROWS * SURFACE_COLUMNS, 16 * 28);
});
