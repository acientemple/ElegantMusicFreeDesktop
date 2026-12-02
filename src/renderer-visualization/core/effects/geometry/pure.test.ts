import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildPolygonRadii,
    GEOMETRY_MAX_SIDES,
    GEOMETRY_MIN_SIDES,
    normalizeEnergy,
    polygonSidesFromEnergy,
    polygonVertexAngle,
} from "./pure.ts";

test("边数随中频能量变化：安静时最少，响时最多", () => {
    assert.equal(polygonSidesFromEnergy(0), GEOMETRY_MIN_SIDES);
    assert.equal(polygonSidesFromEnergy(1), GEOMETRY_MAX_SIDES);
    assert.ok(
        polygonSidesFromEnergy(0.5) > polygonSidesFromEnergy(0.2),
        "中频更高时边数应当更多",
    );
    // 越界输入要被夹住
    assert.equal(polygonSidesFromEnergy(-5), GEOMETRY_MIN_SIDES);
    assert.equal(polygonSidesFromEnergy(9), GEOMETRY_MAX_SIDES);
});

test("顶点半径由频谱决定：低频强的频段把对应顶点撑开", () => {
    const profile = new Float32Array(64);
    // 只在最低频段放能量
    for (let i = 0; i < 4; i++) {
        profile[i] = 1;
    }
    const radii = buildPolygonRadii(profile, 8, 100);

    assert.equal(radii.length, 8);
    // 第一个顶点对应最低频，应当被撑得最大
    let maxIndex = 0;
    for (let i = 1; i < radii.length; i++) {
        if (radii[i] > radii[maxIndex]) {
            maxIndex = i;
        }
    }
    assert.equal(maxIndex, 0);
    assert.ok(radii[0] > 100 * 1.2, `低频顶点半径应明显大于基础半径，实得 ${radii[0]}`);
    // 高频顶点只拿到基础半径
    assert.ok(radii[7] < radii[0]);
});

test("空频谱给出规整的多边形（各顶点半径一致）", () => {
    const radii = buildPolygonRadii(new Float32Array(0), 6, 80);
    for (let i = 1; i < radii.length; i++) {
        assert.ok(Math.abs(radii[i] - radii[0]) < 1e-6);
    }
});

test("节拍让整体撑开一点", () => {
    const profile = new Float32Array(16).fill(0.5);
    const calm = buildPolygonRadii(profile, 6, 100, 0);
    const punched = buildPolygonRadii(profile, 6, 100, 1);
    assert.ok(punched[0] > calm[0]);
});

test("顶点角度等间隔，且整体随旋转角平移", () => {
    const a = polygonVertexAngle(0, 4, 0);
    const b = polygonVertexAngle(1, 4, 0);
    assert.ok(Math.abs(b - a - Math.PI / 2) < 1e-9);

    const rotated = polygonVertexAngle(0, 4, 0.5);
    assert.ok(Math.abs(rotated - a - 0.5) < 1e-9);
});

test("能量归一化把越界值夹进 0..1", () => {
    assert.equal(normalizeEnergy(-1), 0);
    assert.equal(normalizeEnergy(2), 1);
    assert.equal(normalizeEnergy(0.4), 0.4);
    assert.equal(normalizeEnergy(NaN), 0);
});
