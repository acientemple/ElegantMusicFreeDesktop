import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createStarfieldState,
    spawnShockwave,
    spawnStarBurst,
    starAlpha,
    STAR_MAX_COUNT,
    updateStarfield,
    waveAlpha,
    WAVE_MAX_COUNT,
} from "./pure.ts";

test("爆发会生成粒子，数量随能量增加", () => {
    const calm = createStarfieldState();
    const loud = createStarfieldState();
    spawnStarBurst(calm, 100, 100, 0, 0);
    spawnStarBurst(loud, 100, 100, 1, 0);
    assert.ok(loud.stars.length > calm.stars.length);
    assert.ok(loud.stars.length > 0);
});

test("粒子总数有上限", () => {
    const state = createStarfieldState();
    for (let i = 0; i < 20; i++) {
        spawnStarBurst(state, 100, 100, 1, 0);
    }
    assert.ok(state.stars.length <= STAR_MAX_COUNT);
});

test("粒子会移动并逐渐停下，寿命到头就消失", () => {
    const state = createStarfieldState();
    spawnStarBurst(state, 100, 100, 1, 0);
    const startX = state.stars[0].x;
    updateStarfield(state, 0.1);
    assert.notEqual(state.stars[0].x, startX);

    for (let i = 0; i < 200; i++) {
        updateStarfield(state, 1 / 60);
    }
    assert.equal(state.stars.length, 0);
});

test("冲击波环向外扩散并按时消失", () => {
    const state = createStarfieldState();
    spawnShockwave(state, 50, 50, 0, 0.5);
    assert.equal(state.waves.length, 1);
    updateStarfield(state, 0.2);
    assert.ok(state.waves[0].radius > 0);
    for (let i = 0; i < 100; i++) {
        updateStarfield(state, 1 / 60);
    }
    assert.equal(state.waves.length, 0);
});

test("冲击波环数量有上限", () => {
    const state = createStarfieldState();
    for (let i = 0; i < 40; i++) {
        spawnShockwave(state, 0, 0, 0, 5);
    }
    assert.ok(state.waves.length <= WAVE_MAX_COUNT);
});

test("透明度随寿命衰减且不越界", () => {
    const state = createStarfieldState();
    spawnStarBurst(state, 0, 0, 1, 0);
    spawnShockwave(state, 0, 0, 0, 1);
    const alpha = starAlpha(state.stars[0]);
    const wave = waveAlpha(state.waves[0]);
    assert.ok(alpha >= 0 && alpha <= 1);
    assert.ok(wave >= 0 && wave <= 1);
    updateStarfield(state, 0.4);
    assert.ok(starAlpha(state.stars[0]) < alpha);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：STAR_DRAG 0.94 / WAVE_SPEED 420", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.STAR_DRAG, 0.94);
    assert.equal(m.WAVE_SPEED, 420);
});
