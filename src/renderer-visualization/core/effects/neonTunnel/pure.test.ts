import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createNeonState,
    createNeonStreaks,
    NEON_BASE_RADIUS,
    NEON_MAX_Z,
    NEON_RADIUS_STEP,
    neonRingAlpha,
    neonRingRadius,
    neonRingWidth,
    neonRingZ,
    updateNeonState,
    updateNeonStreaks,
} from "./pure.ts";

test("相位推进且始终落在深度范围内", () => {
    const state = createNeonState();
    for (let i = 0; i < 500; i++) {
        updateNeonState(state, 1 / 60, 8);
        assert.ok(state.phase >= 0 && state.phase < NEON_MAX_Z);
    }
});

test("环的深度绕回内圈，不会无限增长", () => {
    const state = createNeonState();
    updateNeonState(state, 1, 100);
    const z = neonRingZ(state.phase, 0);
    assert.ok(z >= 0 && z < NEON_MAX_Z);
});

test("半径随深度指数增长", () => {
    const first = neonRingRadius(1);
    const second = neonRingRadius(2);
    assert.ok(second > first);
    assert.ok(Math.abs(second / first - NEON_RADIUS_STEP) < 1e-6);
    assert.equal(neonRingRadius(0), NEON_BASE_RADIUS);
});

test("越靠外的环越淡、越细", () => {
    assert.ok(neonRingAlpha(0) > neonRingAlpha(NEON_MAX_Z / 2));
    assert.ok(neonRingAlpha(NEON_MAX_Z / 2) > neonRingAlpha(NEON_MAX_Z - 0.01));
    assert.ok(neonRingWidth(0) > neonRingWidth(NEON_MAX_Z - 1));
});

test("速度线数量固定，推进后仍在深度范围内", () => {
    const streaks = createNeonStreaks(12);
    assert.equal(streaks.length, 12);
    for (let i = 0; i < 200; i++) {
        updateNeonStreaks(streaks, 1 / 60, 12);
    }
    for (const streak of streaks) {
        assert.ok(streak.zOffset >= 0 && streak.zOffset < NEON_MAX_Z);
    }
});
