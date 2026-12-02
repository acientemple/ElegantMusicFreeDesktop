import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildSilkGeometry,
    createSilkLayers,
    sampleSilkSculpture,
    silkFoldBrightness,
    silkFoldPhase,
    SILK_LAYER_COUNT,
    SILK_SEGMENTS,
} from "./pure.ts";

test("绸缎层数固定，基础位置铺开在画布上", () => {
    const layers = createSilkLayers();
    assert.equal(layers.length, SILK_LAYER_COUNT);
    const first = layers[0].baseX;
    const last = layers[layers.length - 1].baseX;
    assert.ok(first > 0 && first < 1);
    assert.ok(last > first);
});

test("几何切片数固定，中心与半宽都是有限数", () => {
    const layer = createSilkLayers(1)[0];
    const geometry = buildSilkGeometry(layer, 1.5, 0.5, 0.5, 800);
    assert.equal(geometry.count, SILK_SEGMENTS);
    assert.equal(geometry.centers.length, SILK_SEGMENTS);
    for (let i = 0; i < geometry.count; i++) {
        assert.ok(Number.isFinite(geometry.centers[i]));
        assert.ok(Number.isFinite(geometry.halfWidths[i]));
        assert.ok(geometry.halfWidths[i] > 0);
    }
});

test("能量越大绸缎摆得越开", () => {
    const layer = createSilkLayers(1)[0];
    const calm = buildSilkGeometry(layer, 1, 0, 0, 800);
    const loud = buildSilkGeometry(layer, 1, 1, 1, 800);
    const spread = (g: { centers: Float32Array }) => {
        let min = Infinity;
        let max = -Infinity;
        for (const value of g.centers) {
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
        return max - min;
    };
    assert.ok(spread(loud) > spread(calm));
});

test("时间推进时绸缎的形状会变化", () => {
    const layer = createSilkLayers(1)[0];
    const a = buildSilkGeometry(layer, 0, 0.5, 0.5, 800);
    const b = buildSilkGeometry(layer, 2, 0.5, 0.5, 800);
    let changed = false;
    for (let i = 0; i < a.count; i++) {
        if (Math.abs(a.centers[i] - b.centers[i]) > 1e-6) {
            changed = true;
            break;
        }
    }
    assert.ok(changed);
});

test("褶皱亮度在 0..1 之间来回", () => {
    for (let i = 0; i < 50; i++) {
        const value = silkFoldBrightness(silkFoldPhase(i / 50, 1, 0.3));
        assert.ok(value >= 0 && value <= 1);
    }
});

/**
 * 褶皱的明暗对比度由音乐能量决定。
 *
 * 对比度为 0 时褶皱是一片**均匀的暗** ——
 * 安静的时候画面里不该有「高光在动」这回事。
 */
test("对比度为 0 时褶皱亮度恒定", () => {
    const phase = silkFoldPhase(0.4, 1, 0.3);
    assert.equal(silkFoldBrightness(phase, 0), 0.5);
    assert.equal(silkFoldBrightness(phase + 1.2, 0), 0.5);
});

test("对比度越大，褶皱明暗起伏越明显", () => {
    const phase = silkFoldPhase(0.4, 1, 0.3);
    const spread = (contrast: number) =>
        Math.abs(
            silkFoldBrightness(phase, contrast) -
                silkFoldBrightness(phase + Math.PI, contrast),
        );
    assert.ok(spread(1) > spread(0.3));
    assert.ok(spread(0.3) > 0);
});

/**
 * 频谱塑形：每一层绸缎负责一段频段，层内高度对应频率。
 *
 * 低频重的谱型应当把**前面**那层顶起来，
 * 高频重的谱型把**后面**那层顶起来 ——
 * 这就是「谁在响谁那里就动」。
 */
test("频谱雕塑：低频重的谱型顶的是前层", () => {
    const profile = new Float32Array(64);
    profile[4] = 1;

    const front = new Float32Array(SILK_SEGMENTS);
    const back = new Float32Array(SILK_SEGMENTS);
    sampleSilkSculpture(profile, 0, SILK_LAYER_COUNT, front, SILK_SEGMENTS);
    sampleSilkSculpture(
        profile,
        SILK_LAYER_COUNT - 1,
        SILK_LAYER_COUNT,
        back,
        SILK_SEGMENTS,
    );

    const average = (values: Float32Array) => {
        let sum = 0;
        for (const value of values) {
            sum += value;
        }
        return sum / values.length;
    };
    assert.ok(average(front) > average(back));
});

test("频谱雕塑：空频谱雕塑出全 0", () => {
    const out = new Float32Array(SILK_SEGMENTS);
    sampleSilkSculpture(
        new Float32Array(0),
        0,
        SILK_LAYER_COUNT,
        out,
        SILK_SEGMENTS,
    );
    assert.ok([...out].every((value) => value === 0));
});

test("频谱雕塑：层内高度对应频率，顶端是高频", () => {
    // 用第一层（负责最低的那段频谱）来验证：
    // 这一层里，第 0 片是顶端（该频段的最高频），最后一片是底端（最低频）。
    const profile = new Float32Array(64);
    profile[1] = 1;   // 这一层频段的最低频
    profile[11] = 1;  // 这一层频段的最高频
    const out = new Float32Array(SILK_SEGMENTS);
    sampleSilkSculpture(profile, 0, SILK_LAYER_COUNT, out, SILK_SEGMENTS);

    assert.ok(out[0] > 0, "顶端应当取到该频段的最高频");
    assert.ok(out[out.length - 1] > 0, "底端应当取到该频段的最低频");
    // 中间那一段没有能量
    const middle = out[Math.floor(out.length / 2)];
    assert.equal(middle, 0);
});

/**
 * 频谱塑形会真的改变绸缎的形状。
 *
 * 没有这一步，绸缎就只是一条按自己节奏晃动的布，
 * 音乐停了照样晃 —— 那正是「跟音乐没有关联」。
 */
test("频谱雕塑会改变绸缎的轮廓", () => {
    const layer = createSilkLayers(1)[0];
    const quiet = buildSilkGeometry(layer, 1, 0.5, 0.5, 800, 16);
    const sculpture = new Float32Array(16).fill(1);
    const loud = buildSilkGeometry(layer, 1, 0.5, 0.5, 800, 16, sculpture);

    const offsetOf = (g: { centers: Float32Array }) =>
        g.centers[8] - layer.baseX * 800;
    assert.ok(offsetOf(loud) > offsetOf(quiet));
});

test("安静时绸缎几乎不摆", () => {
    const layer = createSilkLayers(1)[0];
    const still = buildSilkGeometry(layer, 1, 0, 0, 800);
    const moving = buildSilkGeometry(layer, 1, 1, 1, 800);
    const spread = (g: { centers: Float32Array }) => {
        let min = Infinity;
        let max = -Infinity;
        for (const value of g.centers) {
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
        return max - min;
    };
    assert.ok(spread(still) < spread(moving) * 0.35);
});
