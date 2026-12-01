import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildRays,
    computeRayDrive,
    resolveRayCore,
    resolveRayTransform,
    sampleRayEnergy,
    type IRayOptions,
} from "./pure.ts";

/** 画布尺寸（测试里固定，省得每次都算） */
const WIDTH = 480;
const HEIGHT = 300;

/** 一组默认入参，测试里按需覆盖 */
function makeOptions(overrides: Partial<IRayOptions> = {}): IRayOptions {
    return {
        count: 12,
        centerX: WIDTH / 2,
        centerY: HEIGHT / 2,
        innerRadius: 12,
        maxLength: 220,
        profile: new Float32Array(0),
        time: 1.5,
        pulse: 0,
        shake: 0,
        wobble: 0.05,
        ...overrides,
    };
}

/** 求一组数的平均值 */
function average(values: Float32Array): number {
    if (values.length === 0) {
        return 0;
    }
    let sum = 0;
    for (const value of values) {
        sum += value;
    }
    return sum / values.length;
}

/* ------------------------------------------------------------------ *
 * buildRays
 * ------------------------------------------------------------------ */

test("光线数量按请求来，各数组长度一致", () => {
    const rays = buildRays(makeOptions({ count: 12 }));
    assert.equal(rays.count, 12);
    assert.equal(rays.angles.length, 12);
    assert.equal(rays.lengths.length, 12);
    assert.equal(rays.widths.length, 12);
    assert.equal(rays.energies.length, 12);
    assert.equal(rays.bases.length, 24);
    assert.equal(rays.tips.length, 24);
});

test("光线几何全是有限数，长度、粗细都在合理区间", () => {
    const rays = buildRays(makeOptions({ profile: new Float32Array(64).fill(1) }));
    for (const value of rays.angles) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of rays.bases) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of rays.tips) {
        assert.ok(Number.isFinite(value));
    }
    for (let i = 0; i < rays.count; i++) {
        assert.ok(rays.lengths[i] > 0);
        assert.ok(rays.widths[i] > 0);
        assert.ok(rays.energies[i] >= 0 && rays.energies[i] <= 1);
    }
});

test("频谱能量影响光线的长度", () => {
    const quiet = buildRays(makeOptions());
    const loud = buildRays(
        makeOptions({ profile: new Float32Array(64).fill(1) }),
    );
    assert.ok(
        average(loud.lengths) > average(quiet.lengths),
        "有能量时光线必须更长",
    );
});

test("节拍让光线整体暴涨（更长更粗）", () => {
    const calm = buildRays(makeOptions());
    const hit = buildRays(makeOptions({ pulse: 1 }));
    assert.ok(average(hit.lengths) > average(calm.lengths));
    assert.ok(average(hit.widths) > average(calm.widths));
});

test("抖动让光芒散开（角度被推开）", () => {
    const calm = buildRays(makeOptions({ shake: 0 }));
    const shaken = buildRays(makeOptions({ shake: 1 }));
    let changed = 0;
    for (let i = 0; i < calm.count; i++) {
        if (calm.angles[i] !== shaken.angles[i]) {
            changed++;
        }
    }
    assert.ok(changed > 0, "抖动必须改变光线的角度");
});

test("同一入参的结果是可复现的", () => {
    const a = buildRays(makeOptions({ profile: new Float32Array(64).fill(0.5) }));
    const b = buildRays(makeOptions({ profile: new Float32Array(64).fill(0.5) }));
    assert.deepEqual(Array.from(a.angles), Array.from(b.angles));
    assert.deepEqual(Array.from(a.lengths), Array.from(b.lengths));
    assert.deepEqual(Array.from(a.tips), Array.from(b.tips));
});

test("边界情况不抛异常", () => {
    const empty = buildRays(makeOptions({ count: 0 }));
    assert.equal(empty.count, 0);
    assert.equal(empty.angles.length, 0);
    assert.doesNotThrow(() => buildRays(makeOptions({ count: -5 })));
    assert.doesNotThrow(() =>
        buildRays(
            makeOptions({
                count: 8,
                profile: new Float32Array(0),
                innerRadius: 100,
                maxLength: 10,
            }),
        ),
    );
});

/* ------------------------------------------------------------------ *
 * sampleRayEnergy
 * ------------------------------------------------------------------ */

test("角度映射到频谱位置，方向对得上", () => {
    const profile = new Float32Array(8);
    profile[0] = 1;
    profile[3] = 0.5;
    assert.equal(sampleRayEnergy(profile, 0), 1);
    // 2π 与 0 是同一个方向
    assert.ok(Math.abs(sampleRayEnergy(profile, Math.PI * 2) - 1) < 1e-6);
    // 负角度要绕回正方向
    assert.ok(Math.abs(sampleRayEnergy(profile, -Math.PI * 2) - 1) < 1e-6);
    // 取第 3 格的中心（正好落在格子边界上时，浮点误差会掉到隔壁格）
    assert.equal(sampleRayEnergy(profile, (3.5 / 8) * Math.PI * 2), 0.5);
});

test("空频谱取不到能量", () => {
    assert.equal(sampleRayEnergy(new Float32Array(0), 1.2), 0);
});

/* ------------------------------------------------------------------ *
 * resolveRayCore
 * ------------------------------------------------------------------ */

test("中心核半径随冲击变大", () => {
    assert.equal(resolveRayCore(20, 0, 0), 20);
    assert.ok(resolveRayCore(20, 1, 0) > 20);
    assert.ok(resolveRayCore(20, 0, 1) > 20);
    assert.ok(resolveRayCore(20, 1, 1) > resolveRayCore(20, 1, 0));
});

test("中心核半径不会变成负数", () => {
    assert.equal(resolveRayCore(-5, 0, 0), 0);
    assert.ok(resolveRayCore(0, 1, 1) >= 0);
});

/* ------------------------------------------------------------------ *
 * computeRayDrive
 * ------------------------------------------------------------------ */

test("低频管亮度、高频管粗细", () => {
    const lowProfile = new Float32Array(64);
    lowProfile.fill(1, 0, 12);
    const low = computeRayDrive(lowProfile);
    assert.ok(low.brightness > 0.5, "低频应该撑起亮度");
    assert.ok(low.thickness < 0.05);

    const highProfile = new Float32Array(64);
    highProfile.fill(1, 45, 64);
    const high = computeRayDrive(highProfile);
    assert.ok(high.thickness > 0.5, "高频应该撑起粗细");
    assert.ok(high.brightness < 0.05);
});

test("空频谱与过短频谱都算不出 NaN", () => {
    const empty = computeRayDrive(new Float32Array(0));
    assert.equal(empty.brightness, 0);
    assert.equal(empty.core, 0);
    assert.equal(empty.thickness, 0);

    // 剖面只有 2 个点时，除法会炸出 NaN，这里必须兜住
    const short = computeRayDrive(new Float32Array(2).fill(1));
    assert.ok(Number.isFinite(short.brightness));
    assert.ok(Number.isFinite(short.core));
    assert.ok(Number.isFinite(short.thickness));
});

/* ------------------------------------------------------------------ *
 * resolveRayTransform
 * ------------------------------------------------------------------ */

test("没有抖动就不位移，推近系数照用", () => {
    const calm = resolveRayTransform(WIDTH, HEIGHT, 0, 1.15, 2);
    assert.ok(Math.abs(calm.offsetX) < 1e-9);
    assert.ok(Math.abs(calm.offsetY) < 1e-9);
    assert.equal(calm.scale, 1.15);
});

test("抖动幅度有界，且不会把画面缩小", () => {
    const shaken = resolveRayTransform(WIDTH, HEIGHT, 1, 0.5, 2);
    assert.ok(Math.abs(shaken.offsetX) <= WIDTH * 0.02 + 1e-6);
    assert.ok(Math.abs(shaken.offsetY) <= HEIGHT * 0.02 + 1e-6);
    assert.ok(shaken.scale >= 1);
});
