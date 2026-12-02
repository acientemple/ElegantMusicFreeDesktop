import { test } from "node:test";
import assert from "node:assert/strict";
import {
    orbitNodeBrightness,
    orbitNodeOffset,
    orbitRingCount,
    orbitRingRadius,
    orbitRotationPerSecond,
    ORBIT_NODES,
    ORBIT_RING_COUNT,
} from "./pure.ts";

test("转速由 BPM 决定：BPM 越高转得越快", () => {
    const slow = orbitRotationPerSecond(60);
    const fast = orbitRotationPerSecond(180);
    assert.ok(fast > slow);
    // 120BPM 时正好 1 圈/秒
    assert.ok(
        Math.abs(orbitRotationPerSecond(120) - Math.PI * 2) < 1e-9,
    );
});

test("估不出 BPM 时退化成固定慢速，且不会停住", () => {
    const fallback = orbitRotationPerSecond(0);
    assert.ok(fallback > 0);
    assert.equal(orbitRotationPerSecond(0), orbitRotationPerSecond(0));
});

test("轨道半径由内到外递增", () => {
    const inner = orbitRingRadius(0, 4, 100);
    const outer = orbitRingRadius(3, 4, 100);
    assert.ok(outer > inner);
    assert.equal(orbitRingRadius(0, 0, 100), 0);
});

test("节点偏移跟着角度对应的频段走", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    const loud = orbitNodeOffset(profile, 0, ORBIT_NODES);
    const quiet = orbitNodeOffset(profile, Math.PI, ORBIT_NODES);
    assert.ok(loud > quiet);
});

test("亮度与偏移一致：鼓出来的地方也是最亮的地方", () => {
    const profile = new Float32Array(32);
    profile[16] = 1;
    const angle = (16 / 32) * Math.PI * 2;
    assert.ok(
        Math.abs(
            orbitNodeBrightness(profile, angle, ORBIT_NODES) -
                orbitNodeOffset(profile, angle, ORBIT_NODES),
        ) < 1e-9,
    );
});

test("空频谱让所有节点归位", () => {
    assert.equal(orbitNodeOffset(new Float32Array(0), 0, ORBIT_NODES), 0);
});

test("圈数随能量增加且不超过上限", () => {
    assert.ok(orbitRingCount(1) <= ORBIT_RING_COUNT);
    assert.ok(orbitRingCount(0) < orbitRingCount(1));
});
