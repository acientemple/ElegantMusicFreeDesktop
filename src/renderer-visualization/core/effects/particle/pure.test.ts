import { test } from "node:test";
import assert from "node:assert/strict";
import {
    PARTICLE_EMITTER_COUNT,
    PARTICLE_MAX_LIFE,
    PARTICLE_MIN_LIFE,
    planEmitters,
} from "./pure.ts";

test("发射口按频段从左到右排开", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    profile[31] = 1;

    const emitters = planEmitters(profile, 12);
    assert.ok(emitters.length >= 2);

    const xs = emitters.map((e) => e.x);
    for (let i = 1; i < xs.length; i++) {
        assert.ok(xs[i] >= xs[i - 1], "发射口应当按频段从左到右排列");
    }
    assert.ok(emitters[0].x < 0.2, "最低频应当在最左侧");
    assert.ok(
        emitters[emitters.length - 1].x > 0.8,
        "最高频应当在最右侧",
    );
});

test("能量决定初速与寿命", () => {
    const quiet = new Float32Array(16);
    quiet[0] = 0.1;
    const loud = new Float32Array(16);
    loud[0] = 1;

    const soft = planEmitters(quiet, 8)[0];
    const heavy = planEmitters(loud, 8)[0];

    assert.ok(heavy.speed > soft.speed, "响的频段应当喷得更远");
    assert.ok(heavy.lifetime > soft.lifetime, "响的频段应当喷得更久");
    // 能量 0.1 的频段，寿命落在最小值与最大值之间
    assert.ok(
        Math.abs(
            soft.lifetime -
                (PARTICLE_MIN_LIFE +
                    0.1 * (PARTICLE_MAX_LIFE - PARTICLE_MIN_LIFE)),
        ) < 1e-6,
    );
    assert.equal(heavy.lifetime, PARTICLE_MAX_LIFE);
});

test("没有能量的频段不产生发射口", () => {
    assert.equal(planEmitters(new Float32Array(0), 8).length, 0);
    assert.equal(planEmitters(new Float32Array(16), 8).length, 0);
});

test("发射口数量不超过设定值", () => {
    const profile = new Float32Array(64).fill(0.5);
    const emitters = planEmitters(profile, PARTICLE_EMITTER_COUNT);
    assert.ok(emitters.length <= PARTICLE_EMITTER_COUNT);
});

test("发射方向朝上并呈扇形展开", () => {
    const profile = new Float32Array(16).fill(0.5);
    const emitters = planEmitters(profile, 4);
    assert.ok(emitters.length > 1);
    // 全部朝上（-PI/2 附近）
    for (const emitter of emitters) {
        assert.ok(emitter.angle < -Math.PI / 2 + 0.6);
        assert.ok(emitter.angle > -Math.PI / 2 - 0.6);
    }
    // 左边往左偏、右边往右偏
    assert.ok(emitters[0].angle < -Math.PI / 2);
    assert.ok(emitters[emitters.length - 1].angle > -Math.PI / 2);
});
