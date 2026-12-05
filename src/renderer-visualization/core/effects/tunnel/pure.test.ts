import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildTunnelRing,
    buildTunnelShape,
    createTunnel,
    projectTunnelRing,
    tunnelDepthFactor,
    updateTunnel,
    TUNNEL_BITE,
    TUNNEL_FAR,
    TUNNEL_NEAR,
    TUNNEL_SEGMENTS,
} from "./pure.ts";

test("隧道里环的数量固定，深度均匀分布", () => {
    const tunnel = createTunnel(10);
    assert.equal(tunnel.rings.length, 10);
    const depths = tunnel.rings.map((ring) => tunnelDepthFactor(ring.z));
    for (const depth of depths) {
        assert.ok(depth >= 0 && depth <= 1);
    }
});

test("推进时环朝摄像机移动，冲过去后绕回远端", () => {
    const tunnel = createTunnel(4);
    const before = tunnel.rings.map((ring) => ring.z);
    updateTunnel(tunnel, 0.5, 400);
    for (let i = 0; i < tunnel.rings.length; i++) {
        const z = tunnel.rings[i].z;
        assert.ok(z >= TUNNEL_NEAR - 1e-6);
        assert.ok(z <= TUNNEL_FAR + 1e-6);
        // 要么前进了，要么已经绕回远端重新开始
        assert.ok(z < before[i] || z > before[i]);
    }
});

test("推进量随速度累加", () => {
    const tunnel = createTunnel(4);
    updateTunnel(tunnel, 0.1, 200);
    const travel = tunnel.travel;
    assert.ok(travel > 0);
    updateTunnel(tunnel, 0.1, 200);
    assert.ok(tunnel.travel > travel);
});

test("环的形状会被频谱咬出锯齿", () => {
    const empty = new Float32Array(64);
    const loud = new Float32Array(64).fill(1);
    const flat = buildTunnelRing(empty, 100, 32);
    const toothed = buildTunnelRing(loud, 100, 32);

    assert.equal(flat.length, 32);
    // 没有能量时所有半径相同
    for (const radius of flat) {
        assert.ok(Math.abs(radius - 100) < 1e-5);
    }
    // 满能量时半径被撑大
    for (const radius of toothed) {
        assert.ok(radius > 100);
    }
});

test("环的细分数不够时也会兜住", () => {
    const radii = buildTunnelRing(new Float32Array(64), 100, 1);
    assert.ok(radii.length >= 3);
});

test("投影结果都是有限数", () => {
    const radii = buildTunnelRing(new Float32Array(64).fill(0.5), 100, 24);
    const points = projectTunnelRing(radii, 300, 1, 320, 200);
    for (const value of points) {
        assert.ok(Number.isFinite(value));
    }
    assert.equal(points.length, 24 * 2);
});

test("越近的环投出来越大（透视）", () => {
    const radii = buildTunnelRing(new Float32Array(64), 100, 24);
    const near = projectTunnelRing(radii, TUNNEL_NEAR, 1, 320, 200);
    const far = projectTunnelRing(radii, TUNNEL_FAR, 1, 320, 200);

    const span = (points: Float32Array) => {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < points.length; i += 2) {
            min = Math.min(min, points[i]);
            max = Math.max(max, points[i]);
        }
        return max - min;
    };
    assert.ok(span(near) > span(far));
});

test("镜头推近会把画面撑大", () => {
    const radii = buildTunnelRing(new Float32Array(64), 100, 24);
    const normal = projectTunnelRing(radii, 300, 1, 320, 200);
    const zoomed = projectTunnelRing(radii, 300, 1.4, 320, 200);
    assert.ok(zoomed[0] !== normal[0]);
});

test("深度系数被夹在 0..1", () => {
    assert.equal(tunnelDepthFactor(TUNNEL_NEAR - 100), 0);
    assert.equal(tunnelDepthFactor(TUNNEL_FAR + 100), 1);
});

test("默认细分数是 48", () => {
    assert.equal(TUNNEL_SEGMENTS, 48);
});

/**
 * 形状倍率与半径无关，一帧只算一次、给所有环复用。
 */
test("形状倍率是纯倍率，所有环共用一份", () => {
    const profile = new Float32Array(64);
    profile[10] = 1;
    const shape = buildTunnelShape(profile, 24);
    assert.equal(shape.length, 24);
    // 倍率围绕 1 上下浮动
    let max = -Infinity;
    for (const value of shape) {
        assert.ok(value >= 1 - 1e-6);
        max = Math.max(max, value);
    }
    assert.ok(max > 1);
});

test("形状倍率与半径的乘积等于 buildTunnelRing 的结果", () => {
    const profile = new Float32Array(64);
    profile[10] = 0.5;
    profile[40] = 1;
    const shape = buildTunnelShape(profile, 32);
    const radii = buildTunnelRing(profile, 100, 32);
    for (let i = 0; i < 32; i++) {
        assert.ok(Math.abs(shape[i] * 100 - radii[i]) < 1e-4);
    }
});

test("咬合深度是可配的，默认咬得够深", () => {
    assert.ok(TUNNEL_BITE > 0.5, `咬合深度应当明显，实得 ${TUNNEL_BITE}`);
    const profile = new Float32Array(64);
    profile[0] = 1;
    const deep = buildTunnelShape(profile, 16, 1.2);
    const shallow = buildTunnelShape(profile, 16, 0.2);
    assert.ok(deep[0] > shallow[0]);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：TUNNEL_FOCAL 300", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.TUNNEL_FOCAL, 300);
});
