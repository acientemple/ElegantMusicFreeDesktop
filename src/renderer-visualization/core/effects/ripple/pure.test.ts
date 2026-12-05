import { test } from "node:test";
import assert from "node:assert/strict";
import {
    addRippleSource,
    advanceRippleState,
    createRippleState,
    RIPPLE_LIFETIME,
    RIPPLE_MAX_SOURCES,
    RIPPLE_RING_COUNT,
    rippleRingAlpha,
    rippleRingRadius,
    rippleRingWidth,
    rippleWobble,
} from "./pure.ts";

test("波源按寿命清掉，没过期的留下", () => {
    const state = createRippleState();
    addRippleSource(state, 10, 10, 0, 1, 0);
    addRippleSource(state, 20, 20, 0, 1, 0);

    advanceRippleState(state, 1);
    assert.equal(state.sources.length, 2);

    advanceRippleState(state, RIPPLE_LIFETIME + 1);
    assert.equal(state.sources.length, 0);
});

test("波源数量有上限，超出后丢最老的", () => {
    const state = createRippleState();
    for (let i = 0; i < RIPPLE_MAX_SOURCES + 20; i++) {
        addRippleSource(state, i, i, 0, 1, 0);
    }
    assert.equal(state.sources.length, RIPPLE_MAX_SOURCES);
    // 丢的是最老的，留下的应该是最后一个
    assert.equal(state.sources[state.sources.length - 1].x, RIPPLE_MAX_SOURCES + 19);
});

test("半径随时间线性扩张，后一圈滞后一个波长", () => {
    const age = 1;
    const first = rippleRingRadius(age, 0);
    const second = rippleRingRadius(age, 1);
    assert.ok(first > second);
    assert.ok(Math.abs(first - second - 42) < 1e-6);
});

test("透明度随寿命衰减、随圈数变弱，超期归零", () => {
    const early = rippleRingAlpha(0.2, 0, 1);
    const late = rippleRingAlpha(RIPPLE_LIFETIME - 0.2, 0, 1);
    assert.ok(early > late);
    assert.ok(rippleRingAlpha(0.2, 1, 1) < early);
    assert.equal(rippleRingAlpha(RIPPLE_LIFETIME + 0.1, 0, 1), 0);
    assert.equal(rippleRingAlpha(-1, 0, 1), 0);
});

test("圈数固定，线宽越靠外越细", () => {
    assert.equal(RIPPLE_RING_COUNT, 7);
    assert.ok(rippleRingWidth(0) > rippleRingWidth(RIPPLE_RING_COUNT - 1));
    assert.ok(rippleRingWidth(RIPPLE_RING_COUNT - 1) > 0);
});

/**
 * 扩散速度由低频能量决定：低频越猛，涟漪荡得越快。
 *
 * 这条性质是「音乐停了画面也停」的关键 ——
 * 速度不能有与音乐无关的固定分量。
 */
test("波源可以带自己的扩散速度", () => {
    const fast = rippleRingRadius(1, 0, 1.8);
    const normal = rippleRingRadius(1, 0, 1);
    const slow = rippleRingRadius(1, 0, 0.4);
    assert.ok(fast > normal);
    assert.ok(normal > slow);
    assert.ok(Math.abs(fast / normal - 1.8) < 1e-6);
});

test("波源记住了自己的速度与粗糙度", () => {
    const state = createRippleState();
    addRippleSource(state, 10, 10, 0, 1, 0, 1.5, 2);
    assert.equal(state.sources[0].speed, 1.5);
    assert.equal(state.sources[0].roughness, 2);
});

/**
 * 边缘粗糙度由高频能量决定：高频越碎，涟漪的边越毛躁。
 */
test("粗糙度越高，涟漪边缘起伏越大", () => {
    const spread = (roughness: number) => {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i <= 64; i++) {
            const value = rippleWobble((i / 64) * Math.PI * 2, 1, 0, roughness);
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
        return max - min;
    };
    assert.ok(spread(2) > spread(1));
    assert.ok(spread(1) > 0);
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：涟漪速度 / 波长 / 分段数", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.RIPPLE_SPEED, 235);
    assert.equal(m.RIPPLE_WAVELENGTH, 42);
    assert.equal(m.RIPPLE_SEGMENTS, 54);
});
