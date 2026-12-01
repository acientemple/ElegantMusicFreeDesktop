import { test } from "node:test";
import assert from "node:assert/strict";
import {
    collectActiveRings,
    createRingPool,
    ringsPerBeat,
    spawnRing,
    updateRingPool,
} from "./pure.ts";

test("圆环池容量固定，槽位循环复用", () => {
    const pool = createRingPool(4);
    assert.equal(pool.rings.length, 4);
    assert.equal(pool.cursor, 0);

    spawnRing(pool, { radius: 1 });
    assert.equal(pool.cursor, 1);
    // 放满一圈后回到起点
    for (let i = 0; i < 4; i++) {
        spawnRing(pool, { radius: i });
    }
    assert.equal(pool.cursor, 1);
});

test("放出的环默认是激活的", () => {
    const pool = createRingPool(3);
    const ring = spawnRing(pool, {});
    assert.equal(ring.active, true);
    assert.ok(ring.speed > 0);
    assert.ok(ring.alpha > 0);
});

test("环会变大、变淡，最后消失", () => {
    const pool = createRingPool(2);
    spawnRing(pool, { radius: 0, speed: 300, alpha: 0.5 });
    updateRingPool(pool, 0.1);
    assert.ok(pool.rings[0].radius > 0);
    assert.ok(pool.rings[0].alpha < 0.5);

    // 一直推进，最终 alpha 归零、环被回收
    for (let i = 0; i < 200; i++) {
        updateRingPool(pool, 0.05);
    }
    assert.equal(pool.rings[0].active, false);
    assert.equal(collectActiveRings(pool).length, 0);
});

test("速度会衰减", () => {
    const pool = createRingPool(1);
    const ring = spawnRing(pool, { speed: 400 });
    const before = ring.speed;
    updateRingPool(pool, 0.016);
    assert.ok(ring.speed < before);
});

test("收集到的都是正在显示的环", () => {
    const pool = createRingPool(4);
    spawnRing(pool, { alpha: 0.9 });
    spawnRing(pool, { alpha: 0.4 });
    assert.equal(collectActiveRings(pool).length, 2);
});

test("节拍越强，放出的环越多", () => {
    assert.equal(ringsPerBeat(0.1), 0);
    assert.equal(ringsPerBeat(0.4), 1);
    assert.equal(ringsPerBeat(0.9), 2);
});

test("dt 为负或过大都不会炸", () => {
    const pool = createRingPool(2);
    spawnRing(pool, { speed: 300, alpha: 1 });
    updateRingPool(pool, -1);
    updateRingPool(pool, 100);
    assert.ok(Number.isFinite(pool.rings[0].radius));
    assert.ok(Number.isFinite(pool.rings[0].alpha));
});
