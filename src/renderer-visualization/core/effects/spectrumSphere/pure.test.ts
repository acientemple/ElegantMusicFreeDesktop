import { test } from "node:test";
import assert from "node:assert/strict";
import {
    SPHERE_LAT,
    SPHERE_LON,
    SPHERE_OFFSET_SCALE,
    sphereProject,
    sphereRadiusOffset,
    sphereVertex,
} from "./pure.ts";

test("球面顶点落在单位球面上", () => {
    const point = sphereVertex(5, SPHERE_LON, 3, SPHERE_LAT);
    const radius = Math.hypot(point.x, point.y, point.z);
    assert.ok(Math.abs(radius - 1) < 1e-6, `半径应为 1，实得 ${radius}`);
});

test("两极的 y 坐标接近 ±1", () => {
    const north = sphereVertex(0, SPHERE_LON, 0, SPHERE_LAT);
    const south = sphereVertex(0, SPHERE_LON, SPHERE_LAT, SPHERE_LAT);
    assert.ok(Math.abs(north.y - 1) < 1e-6);
    assert.ok(Math.abs(south.y + 1) < 1e-6);
});

test("半径偏移跟着经度对应的频段走", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    const loud = sphereRadiusOffset(profile, 0, 20);
    const quiet = sphereRadiusOffset(profile, 10, 20);
    assert.ok(loud > quiet);
});

test("空频谱让球面保持原样", () => {
    assert.equal(sphereRadiusOffset(new Float32Array(0), 0, 20), 0);
});

/**
 * 频谱把球面推出去的幅度不能太小。
 *
 * 幅度太小的时候，音乐再怎么变，球面也只是轻轻抖一下 ——
 * 看起来就「跟音乐没关系」。
 */
test("频谱对球面的推挤幅度足够明显", () => {
    assert.ok(
        SPHERE_OFFSET_SCALE > 0.5,
        `推挤幅度应当明显，实得 ${SPHERE_OFFSET_SCALE}`,
    );
    const profile = new Float32Array(32);
    profile[0] = 1;
    const offset = sphereRadiusOffset(profile, 0, 20);
    assert.ok(offset > 0.2, `满频段应当把球面顶出去，实得 ${offset}`);
});

test("投影：远处的点更靠近中心", () => {
    const near = sphereProject(1, 0, -1, 100, 400, 300, 3);
    const far = sphereProject(1, 0, 1, 100, 400, 300, 3);
    assert.ok(near.sx > far.sx, "近处的点投影更靠外");
    assert.ok(near.depth > far.depth);
});

test("投影以中心为原点", () => {
    const center = sphereProject(0, 0, 0, 100, 400, 300, 3);
    assert.ok(Math.abs(center.sx - 400) < 1e-6);
    assert.ok(Math.abs(center.sy - 300) < 1e-6);
});

/**
 * 投影尺度必须跟着半径走。
 *
 * 曾经这里把 radius 硬编码成 1，而算好的 baseRadius 根本没传进来 ——
 * 整个球只画了不到一像素，屏幕上只剩中心一个点，
 * 频谱再怎么变都看不出来（时间基线差异精确为 0 就是这么来的）。
 */
test("投影尺度跟着传入的半径走", () => {
    const small = sphereProject(1, 0, 0, 10, 400, 300, 3);
    const big = sphereProject(1, 0, 0, 100, 400, 300, 3);
    assert.ok(
        Math.abs(big.sx - 400) > Math.abs(small.sx - 400) * 5,
        `半径放大 10 倍，投影也应当明显变大：${small.sx} → ${big.sx}`,
    );
});

test("整张球面投影后仍然是个大圆，而不是一个点", () => {
    // 用真实的球面参数走一遍：半径 172、视口 960x540
    const baseRadius = 172;
    const cx = 480;
    const cy = 270;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let lat = 0; lat <= SPHERE_LAT; lat++) {
        for (let lon = 0; lon < SPHERE_LON; lon++) {
            const vertex = sphereVertex(lon, SPHERE_LON, lat, SPHERE_LAT);
            const projected = sphereProject(
                vertex.x,
                vertex.y,
                vertex.z,
                baseRadius,
                cx,
                cy,
                3.4,
            );
            if (projected.sx < minX) minX = projected.sx;
            if (projected.sx > maxX) maxX = projected.sx;
        }
    }
    const span = maxX - minX;
    assert.ok(
        span > baseRadius,
        `球面横向跨度应当大于半径，实得 ${span.toFixed(1)}（半径 ${baseRadius}）`,
    );
});
