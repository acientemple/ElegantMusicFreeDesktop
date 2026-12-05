import { test } from "node:test";
import assert from "node:assert/strict";
import {
    advectField,
    buildVelocityField,
    curlAt,
    planInjection,
    planVortices,
    sampleField,
} from "./pure.ts";

test("注入点跟着频谱走：低频在左，高频在右", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    profile[31] = 1;

    const injections = planInjection(profile, 16, 8, 16);
    assert.ok(injections.length >= 2, "两处能量都应当被注入");

    const columns = injections.map((i) => i.column).sort((a, b) => a - b);
    assert.ok(columns[0] < columns[columns.length - 1], "注入应当分散在不同列上");
    assert.ok(columns[0] <= 1, "最低频应当落在最左侧");
    assert.ok(
        columns[columns.length - 1] >= 14,
        "最高频应当落在最右侧",
    );
});

test("注入点沿竖带铺开，而不是挤成一格", () => {
    const profile = new Float32Array(32).fill(0.8);
    const injections = planInjection(profile, 16, 18, 8);
    const rows = new Set(injections.map((i) => i.row));
    assert.ok(rows.size >= 3, `竖带应当有多个行，实得 ${rows.size}`);
});

test("没有能量的频段不注入", () => {
    const profile = new Float32Array(16);
    profile[3] = 0.8;
    const injections = planInjection(profile, 16, 8, 16);
    assert.ok(injections.length >= 1);
    for (const injection of injections) {
        assert.ok(injection.amount > 0.02);
    }
});

test("空频谱不产生注入", () => {
    assert.equal(planInjection(new Float32Array(0), 16, 8, 8).length, 0);
    assert.equal(planInjection(new Float32Array(16), 16, 8, 8).length, 0);
});

test("注入点在网格范围内", () => {
    const profile = new Float32Array(32).fill(0.5);
    const injections = planInjection(profile, 12, 6, 12);
    for (const injection of injections) {
        assert.ok(injection.column >= 0 && injection.column < 12);
        assert.ok(injection.row >= 0 && injection.row < 6);
    }
});

test("涡旋源跟着频谱走：低频在左，高频在右", () => {
    const profile = new Float32Array(32);
    profile[0] = 1;
    profile[31] = 1;

    const vortices = planVortices(profile, 16, 8, 16);
    assert.ok(vortices.length >= 2);

    const columns = vortices.map((v) => v.column).sort((a, b) => a - b);
    assert.ok(columns[0] <= 1, "最低频涡旋应当在最左侧");
    assert.ok(
        columns[columns.length - 1] >= 14,
        "最高频涡旋应当在最右侧",
    );
});

test("相邻频段的涡旋旋向相反", () => {
    const profile = new Float32Array(32).fill(0.6);
    const vortices = planVortices(profile, 32, 18, 8);
    const signs = vortices.map((v) => Math.sign(v.strength));
    assert.ok(signs.length >= 2);
    assert.notEqual(signs[0], signs[1], "相邻频段的涡旋应当反向");
});

test("涡旋强度由该频段的能量决定", () => {
    const quiet = new Float32Array(32);
    quiet[0] = 0.3;
    const loud = new Float32Array(32);
    loud[0] = 1;

    const quietVortex = planVortices(quiet, 16, 8, 8)[0];
    const loudVortex = planVortices(loud, 16, 8, 8)[0];
    assert.ok(
        Math.abs(loudVortex.strength) > Math.abs(quietVortex.strength),
        "更响的频段涡旋应当更强",
    );
});

test("速度场由涡旋生成，不是空的", () => {
    const profile = new Float32Array(32).fill(0.7);
    const vortices = planVortices(profile, 16, 8, 8);
    const velocity = buildVelocityField(vortices, 16, 8);

    let maxSpeed = 0;
    for (let i = 0; i < velocity.u.length; i++) {
        const speed = Math.hypot(velocity.u[i], velocity.v[i]);
        assert.ok(Number.isFinite(speed), "速度必须有限");
        if (speed > maxSpeed) {
            maxSpeed = speed;
        }
    }
    assert.ok(maxSpeed > 0.01, "涡旋应当产生速度");
    assert.ok(maxSpeed <= 0.8 + 1e-6, `速度应当限速，实得 ${maxSpeed}`);
});

test("空涡旋列表产生零速度场", () => {
    const velocity = buildVelocityField([], 8, 4);
    for (let i = 0; i < velocity.u.length; i++) {
        assert.equal(velocity.u[i], 0);
        assert.equal(velocity.v[i], 0);
    }
});

test("旋度能区分场的旋转方向", () => {
    // 构造一个左高右低的场，旋度应当非零
    const width = 8;
    const height = 4;
    const field = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            field[y * width + x] = x;
        }
    }
    const curl = curlAt(field, 4, 1, width, height);
    assert.ok(curl > 0, `应当检出正旋度，实得 ${curl}`);

    // 均匀场没有旋度
    const flat = new Float32Array(width * height).fill(0.5);
    assert.ok(Math.abs(curlAt(flat, 4, 1, width, height)) < 1e-9);
});

test("双线性采样在格点处取到原值", () => {
    const width = 4;
    const height = 4;
    const field = new Float32Array(width * height);
    for (let i = 0; i < field.length; i++) {
        field[i] = i;
    }
    assert.ok(Math.abs(sampleField(field, 2, 1, width, height) - 6) < 1e-6);
});

test("越界采样不会产生 NaN（负索引会取到 undefined）", () => {
    const width = 4;
    const height = 4;
    const field = new Float32Array(width * height).fill(0.25);
    // 负坐标：x0 为负，(x0 + 1) % width 在 JS 里仍是负数
    for (const [x, y] of [
        [-3.5, -2.5],
        [-1.2, 0.4],
        [6.7, 5.1],
        [-100, -100],
    ]) {
        const value = sampleField(field, x, y, width, height);
        assert.ok(Number.isFinite(value), `采样(${x}, ${y}) 得到 ${value}`);
    }
});

test("平流后场被耗散，总量不增", () => {
    const width = 8;
    const height = 8;
    const field = new Float32Array(width * height);
    field[20] = 1;
    const next = new Float32Array(width * height);
    const velocity = buildVelocityField([], width, height);
    const before = field.reduce((a, b) => a + b, 0);
    advectField(field, next, velocity, width, height, 0.9);
    const after = field.reduce((a, b) => a + b, 0);
    assert.ok(after <= before + 1e-6, `耗散后总量不应增加：${before} → ${after}`);
});

test("平流长时间运行不产生 NaN（曾经的整屏纯色事故）", () => {
    const width = 32;
    const height = 18;
    const density = new Float32Array(width * height);
    const next = new Float32Array(width * height);
    const profile = new Float32Array(32);
    for (let i = 0; i < 32; i++) {
        const u = i / 31;
        profile[i] = Math.max(0, 1 - u * 3.2) * 0.92;
    }
    let velocity = buildVelocityField([], width, height);

    for (let frame = 0; frame < 200; frame++) {
        velocity = buildVelocityField(
            planVortices(profile, width, height, 8),
            width,
            height,
            velocity,
        );
        for (const injection of planInjection(profile, width, height, 8)) {
            density[injection.row * width + injection.column] +=
                injection.amount * 0.22;
        }
        advectField(density, next, velocity, width, height, 0.965);
    }

    for (let i = 0; i < density.length; i++) {
        assert.ok(Number.isFinite(density[i]), `第 ${i} 格是 ${density[i]}`);
    }
});

test("平流把密度搬离注入点，场会铺开而不是堆在一格", () => {
    const width = 32;
    const height = 18;
    const density = new Float32Array(width * height);
    const next = new Float32Array(width * height);
    const profile = new Float32Array(32);
    for (let i = 0; i < 32; i++) {
        const u = i / 31;
        profile[i] = Math.max(0, 1 - u * 3.2) * 0.92;
    }
    let velocity = buildVelocityField([], width, height);

    for (let frame = 0; frame < 200; frame++) {
        velocity = buildVelocityField(
            planVortices(profile, width, height, 8),
            width,
            height,
            velocity,
        );
        for (const injection of planInjection(profile, width, height, 8)) {
            density[injection.row * width + injection.column] +=
                injection.amount * 0.22;
        }
        advectField(density, next, velocity, width, height, 0.965);
    }

    let occupied = 0;
    for (let i = 0; i < density.length; i++) {
        if (density[i] > 0.015) {
            occupied++;
        }
    }
    assert.ok(
        occupied >= 30,
        `涡旋应当把密度铺开，实得只有 ${occupied} 格有内容`,
    );
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：FIELD_MAX_VALUE / SOFTENING 常量", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.FIELD_MAX_VALUE, 3);
    assert.equal(m.SOFTENING, 2.5);
});
