import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildAuroraRibbon,
    computeAuroraDrive,
    computeAuroraLayerAlpha,
    createAuroraLayers,
    createAuroraRibbon,
    resolveAuroraGradientRange,
    resolveAuroraTransform,
    sampleAuroraWave,
    updateAuroraRibbon,
    type IAuroraRibbonOptions,
} from "./pure.ts";

/** 画布尺寸（测试里固定，省得每次都算） */
const WIDTH = 480;
const HEIGHT = 300;

const options: IAuroraRibbonOptions = {
    time: 1.5,
    detail: 0.3,
    surge: 0,
    amplitude: 30,
    bandHeight: 90,
};

/* ------------------------------------------------------------------ *
 * createAuroraLayers
 * ------------------------------------------------------------------ */

test("光幕层数按请求来，最多 5 层", () => {
    assert.equal(createAuroraLayers(4).length, 4);
    assert.equal(createAuroraLayers(99).length, 5);
    assert.equal(createAuroraLayers(0).length, 1);
    assert.equal(createAuroraLayers(-3).length, 1);
});

test("每层参数都是有限数", () => {
    for (const layer of createAuroraLayers(5)) {
        for (const value of Object.values(layer)) {
            assert.ok(Number.isFinite(value));
        }
    }
});

test("层与层的色相是错开的（不会糊成一片）", () => {
    const hues = createAuroraLayers(4).map((layer) => layer.hueShift);
    assert.equal(new Set(hues).size, hues.length);
    assert.ok(Math.min(...hues) >= -40 && Math.max(...hues) <= 40);
});

/* ------------------------------------------------------------------ *
 * sampleAuroraWave
 * ------------------------------------------------------------------ */

test("波形采样落在 -1..1", () => {
    const layer = createAuroraLayers(4)[1];
    for (let i = 0; i <= 40; i++) {
        const value = sampleAuroraWave(layer, i / 40, 3.5, 0.5);
        assert.ok(Number.isFinite(value));
        assert.ok(value >= -1 && value <= 1, `波形越界：${value}`);
    }
});

test("高频细节会改变波形", () => {
    const layer = createAuroraLayers(4)[1];
    let differs = false;
    for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        if (sampleAuroraWave(layer, u, 1.7, 0) !== sampleAuroraWave(layer, u, 1.7, 1)) {
            differs = true;
        }
    }
    assert.ok(differs, "细节抖动必须让波形动起来");
});

test("同一入参的波形是可复现的", () => {
    const layer = createAuroraLayers(4)[2];
    const a = sampleAuroraWave(layer, 0.37, 2.2, 0.5);
    const b = sampleAuroraWave(layer, 0.37, 2.2, 0.5);
    assert.equal(a, b);
});

/* ------------------------------------------------------------------ *
 * buildAuroraRibbon / updateAuroraRibbon
 * ------------------------------------------------------------------ */

test("光幕上下边缘都是有限数，列数与采样点一致", () => {
    const layer = createAuroraLayers(4)[0];
    const ribbon = buildAuroraRibbon(layer, 32, WIDTH, HEIGHT, options);
    assert.equal(ribbon.tops.length, 32);
    assert.equal(ribbon.bottoms.length, 32);
    for (let col = 0; col < 32; col++) {
        assert.ok(Number.isFinite(ribbon.tops[col]));
        assert.ok(Number.isFinite(ribbon.bottoms[col]));
        assert.ok(
            ribbon.bottoms[col] > ribbon.tops[col],
            "下边缘必须在上边缘下面",
        );
    }
    assert.ok(ribbon.minTop <= ribbon.maxBottom);
});

test("上涌把整幕往上抬", () => {
    const layer = createAuroraLayers(4)[0];
    const calm = buildAuroraRibbon(layer, 32, WIDTH, HEIGHT, options);
    const hit = buildAuroraRibbon(layer, 32, WIDTH, HEIGHT, {
        ...options,
        surge: 1,
    });
    for (let col = 0; col < 32; col++) {
        assert.ok(hit.tops[col] < calm.tops[col], `第 ${col} 列没被抬起来`);
    }
});

test("同一入参的光幕是可复现的", () => {
    const layer = createAuroraLayers(4)[3];
    const a = buildAuroraRibbon(layer, 24, WIDTH, HEIGHT, options);
    const b = buildAuroraRibbon(layer, 24, WIDTH, HEIGHT, options);
    assert.deepEqual(Array.from(a.tops), Array.from(b.tops));
    assert.deepEqual(Array.from(a.bottoms), Array.from(b.bottoms));
});

test("复用缓冲与一次性计算的结果一致", () => {
    const layer = createAuroraLayers(4)[1];
    const buffer = createAuroraRibbon(24);
    updateAuroraRibbon(buffer, layer, WIDTH, HEIGHT, options);
    const oneShot = buildAuroraRibbon(layer, 24, WIDTH, HEIGHT, options);
    assert.deepEqual(Array.from(buffer.tops), Array.from(oneShot.tops));
    assert.deepEqual(Array.from(buffer.bottoms), Array.from(oneShot.bottoms));
});

test("边界情况不抛异常", () => {
    const layer = createAuroraLayers(4)[0];
    assert.equal(buildAuroraRibbon(layer, 0, WIDTH, HEIGHT, options).tops.length, 0);
    // 画布尺寸为 0：算不出东西，但也不能炸
    const empty = buildAuroraRibbon(layer, 16, 0, HEIGHT, options);
    assert.equal(empty.tops.length, 16);
    for (const value of empty.tops) {
        assert.ok(Number.isFinite(value));
    }
    assert.doesNotThrow(() =>
        updateAuroraRibbon(
            createAuroraRibbon(8),
            layer,
            WIDTH,
            HEIGHT,
            options,
        ),
    );
});

/* ------------------------------------------------------------------ *
 * computeAuroraDrive
 * ------------------------------------------------------------------ */

test("低频管亮度、中频管高度、高频管细节", () => {
    const lowProfile = new Float32Array(64);
    lowProfile.fill(1, 0, 12);
    const low = computeAuroraDrive(lowProfile);
    assert.ok(low.brightness > 0.5, "低频应该撑起亮度");
    assert.ok(low.height < 0.05);
    assert.ok(low.detail < 0.05);

    const midProfile = new Float32Array(64);
    midProfile.fill(1, 13, 44);
    const mid = computeAuroraDrive(midProfile);
    assert.ok(mid.height > 0.5, "中频应该撑起高度");
    assert.ok(mid.brightness < 0.05);

    const highProfile = new Float32Array(64);
    highProfile.fill(1, 45, 64);
    const high = computeAuroraDrive(highProfile);
    assert.ok(high.detail > 0.5, "高频应该撑起细节");
});

test("空频谱与过短频谱都算不出 NaN", () => {
    const empty = computeAuroraDrive(new Float32Array(0));
    assert.equal(empty.brightness, 0);
    assert.equal(empty.height, 0);
    assert.equal(empty.detail, 0);

    // 剖面只有 2 个点时，除法会炸出 NaN，这里必须兜住
    const short = computeAuroraDrive(new Float32Array(2).fill(1));
    assert.ok(Number.isFinite(short.brightness));
    assert.ok(Number.isFinite(short.height));
    assert.ok(Number.isFinite(short.detail));
});

/* ------------------------------------------------------------------ *
 * resolveAuroraTransform
 * ------------------------------------------------------------------ */

test("没有抖动就不位移，推近系数照用", () => {
    const calm = resolveAuroraTransform(WIDTH, HEIGHT, 0, 1.2, 1.5);
    assert.ok(Math.abs(calm.offsetX) < 1e-9);
    assert.ok(Math.abs(calm.offsetY) < 1e-9);
    assert.equal(calm.scale, 1.2);
});

test("抖动幅度有界，且不会把画面缩小", () => {
    const shaken = resolveAuroraTransform(WIDTH, HEIGHT, 1, 0.5, 1.5);
    assert.ok(Math.abs(shaken.offsetX) <= WIDTH * 0.02 + 1e-6);
    assert.ok(Math.abs(shaken.offsetY) <= HEIGHT * 0.02 + 1e-6);
    assert.ok(shaken.scale >= 1);
});

/* ------------------------------------------------------------------ *
 * computeAuroraLayerAlpha
 * ------------------------------------------------------------------ */

test("层的不透明度在合理区间内，且越靠前越亮", () => {
    const alphas = [0, 1, 2, 3].map((i) => computeAuroraLayerAlpha(i, 4));
    for (const alpha of alphas) {
        assert.ok(alpha > 0 && alpha < 1, `不透明度越界：${alpha}`);
    }
    for (let i = 1; i < alphas.length; i++) {
        assert.ok(alphas[i] > alphas[i - 1]);
    }
});

test("层数与下标越界时按最靠近的一层算", () => {
    assert.equal(computeAuroraLayerAlpha(-5, 4), computeAuroraLayerAlpha(0, 4));
    assert.equal(
        computeAuroraLayerAlpha(99, 4),
        computeAuroraLayerAlpha(3, 4),
    );
    // 只有一层时就是那一层
    assert.equal(computeAuroraLayerAlpha(0, 1), computeAuroraLayerAlpha(0, 4));
});

test("单层的不透明度不会高到把底色盖死", () => {
    // 加色混合下，几层一叠就会烧成纯白，单层必须留出余量
    assert.ok(computeAuroraLayerAlpha(0, 1) <= 0.6);
});

/* ------------------------------------------------------------------ *
 * resolveAuroraGradientRange
 * ------------------------------------------------------------------ */

test("渐变范围夹在画布内", () => {
    // 光幕比画布还高
    const range = resolveAuroraGradientRange(-50, HEIGHT + 200, HEIGHT);
    assert.ok(range.top >= 0);
    assert.ok(range.bottom <= HEIGHT);
    assert.ok(range.bottom > range.top);
});

test("渐变范围不会跑到画布外", () => {
    const range = resolveAuroraGradientRange(40, 120, HEIGHT);
    assert.equal(range.top, 40);
    assert.equal(range.bottom, 120);
});

test("渐变两端不重合（重合会退化成纯色）", () => {
    const range = resolveAuroraGradientRange(80, 80, HEIGHT);
    assert.ok(range.bottom > range.top);
});

test("画布高度非法时给出兜底范围", () => {
    for (const height of [0, -10, Number.NaN]) {
        const range = resolveAuroraGradientRange(0, 100, height);
        assert.ok(Number.isFinite(range.top));
        assert.ok(Number.isFinite(range.bottom));
        assert.ok(range.bottom > range.top);
    }
});
