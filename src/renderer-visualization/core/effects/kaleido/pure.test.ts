import { test } from "node:test";
import assert from "node:assert/strict";
import {
    KALEIDO_SECTORS,
    computeKaleidoGeometry,
    createKaleidoGeometry,
    readWaveform,
    resolveKaleidoSamples,
    sampleKaleidoWave,
    updateKaleidoGeometry,
} from "./pure.ts";

/** 造一段满幅波形（周期 16 的正弦，避免采样点平移后数值恰好不变） */
function loudWaveform(length = 256): Uint8Array {
    const wave = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
        wave[i] = Math.round(128 + 120 * Math.sin((i / 16) * Math.PI * 2));
    }
    return wave;
}

/** 通用入参 */
function baseOptions(overrides: Record<string, unknown> = {}) {
    return {
        waveform: loudWaveform(),
        centerX: 240,
        centerY: 150,
        baseRadius: 80,
        amplitude: 0.5,
        samples: 48,
        ...overrides,
    } as Parameters<typeof computeKaleidoGeometry>[0];
}

/* ------------------------------------------------------------------ *
 * resolveKaleidoSamples
 * ------------------------------------------------------------------ */

test("采样点数随画布尺寸变化且有上下限", () => {
    const small = resolveKaleidoSamples(320, 240);
    const large = resolveKaleidoSamples(1920, 1080);
    assert.ok(large >= small);
    assert.ok(small >= 24 && large <= 160);

    // 退化输入不抛异常
    assert.ok(resolveKaleidoSamples(0, 0) >= 24);
    assert.ok(resolveKaleidoSamples(-100, -100) >= 24);
});

/* ------------------------------------------------------------------ *
 * 波形采样
 * ------------------------------------------------------------------ */

test("波形采样落在 -1..1 之间", () => {
    const values = sampleKaleidoWave(loudWaveform(), 32, 0);
    assert.equal(values.length, 32);
    for (const value of values) {
        assert.ok(Number.isFinite(value));
        assert.ok(value >= -1 && value <= 1);
    }
});

test("波形采样可以环绕读取，不会越界", () => {
    const wave = new Uint8Array([0, 64, 128, 192, 255]);
    // 位置远远超出数组长度，仍然读到有效值
    const value = readWaveform(wave, wave.length * 3 + 1);
    assert.ok(Number.isFinite(value));
    assert.ok(value >= -1 && value <= 1);
    // 负位置同样要安全
    assert.ok(Number.isFinite(readWaveform(wave, -7)));
});

test("空波形不抛异常", () => {
    const values = sampleKaleidoWave(new Uint8Array(0), 16, 0);
    assert.equal(values.length, 16);
    for (const value of values) {
        assert.equal(value, 0);
    }
});

/* ------------------------------------------------------------------ *
 * computeKaleidoGeometry
 * ------------------------------------------------------------------ */

test("投影坐标都是有限数，不会出现 NaN", () => {
    const geometry = computeKaleidoGeometry(baseOptions());
    for (const value of geometry.positions) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of geometry.radii) {
        assert.ok(Number.isFinite(value));
    }
});

test("顶点数等于扇区数乘采样数，扇区号也都对得上", () => {
    const geometry = computeKaleidoGeometry(baseOptions({ samples: 24 }));
    assert.equal(geometry.sectorCount, KALEIDO_SECTORS);
    assert.equal(geometry.vertexCount, KALEIDO_SECTORS * 24);
    for (let i = 0; i < geometry.vertexCount; i++) {
        assert.equal(geometry.sectorOf[i], Math.floor(i / 24));
    }
});

test("半径落在合理区间：底半径 ≤ 半径 ≤ 放大后的上限", () => {
    const geometry = computeKaleidoGeometry(
        baseOptions({ amplitude: 0.5, pulse: 0, petalCount: 0 }),
    );
    for (const radius of geometry.radii) {
        assert.ok(radius >= 0);
        // baseRadius × (0.42 + |value| × amplitude) × 1
        assert.ok(radius <= 80 * (0.42 + 0.5) * 1.001);
    }
});

test("节拍让花瓣张开（半径变大）", () => {
    const quiet = computeKaleidoGeometry(baseOptions({ pulse: 0 }));
    const beat = computeKaleidoGeometry(baseOptions({ pulse: 1 }));

    let quietSum = 0;
    let beatSum = 0;
    for (let i = 0; i < quiet.radii.length; i++) {
        quietSum += quiet.radii[i];
        beatSum += beat.radii[i];
    }
    assert.ok(beatSum > quietSum);
});

test("波形能量确实在影响半径", () => {
    const silent = computeKaleidoGeometry(
        baseOptions({ waveform: new Uint8Array(256).fill(128) }),
    );
    const loud = computeKaleidoGeometry(baseOptions());

    let silentSum = 0;
    let loudSum = 0;
    for (let i = 0; i < silent.radii.length; i++) {
        silentSum += silent.radii[i];
        loudSum += loud.radii[i];
    }
    assert.ok(loudSum > silentSum);
});

test("奇数扇区与偶数扇区互为镜像", () => {
    const geometry = computeKaleidoGeometry(baseOptions({ samples: 12 }));
    const sectorAngle = (Math.PI * 2) / KALEIDO_SECTORS;

    const angleOf = (sector: number, i: number) => {
        const index = sector * 12 + i;
        return Math.atan2(
            geometry.positions[index * 2 + 1] - 150,
            geometry.positions[index * 2] - 240,
        );
    };

    // 第 0 扇区正着走，第 1 扇区倒着走 → 两者关于扇区中线对称
    // 镜像轴在两个扇区的边界上，所以两个角度之和 = 2 × 扇区角
    const a0 = angleOf(0, 3);
    const a1 = angleOf(1, 3);
    const mirror = Math.abs(a0 + a1 - sectorAngle * 2) < 1e-4;
    assert.ok(mirror, "相邻扇区应当互为镜像");
});

test("zoom 让画面整体向观众压近", () => {
    const normal = computeKaleidoGeometry(baseOptions({ zoom: 1 }));
    const pushed = computeKaleidoGeometry(baseOptions({ zoom: 1.5 }));

    const distance = (geometry: { positions: Float32Array }) => {
        let sum = 0;
        for (let i = 0; i < geometry.positions.length; i += 2) {
            sum += Math.hypot(
                geometry.positions[i] - 240,
                geometry.positions[i + 1] - 150,
            );
        }
        return sum / (geometry.positions.length / 2);
    };
    assert.ok(distance(pushed) > distance(normal));
});

test("同一入参算两遍结果一致（没有隐藏状态）", () => {
    const options = baseOptions({ phase: 0.3, rotation: 0.7 });
    const first = computeKaleidoGeometry(options);
    const second = computeKaleidoGeometry(options);
    assert.deepEqual([...first.positions], [...second.positions]);
});

test("退化入参不抛异常", () => {
    const empty = computeKaleidoGeometry(
        baseOptions({ waveform: new Uint8Array(0), samples: 1 }),
    );
    assert.ok(empty.vertexCount > 0);
    for (const value of empty.positions) {
        assert.ok(Number.isFinite(value));
    }
});

/* ------------------------------------------------------------------ *
 * 缓冲复用
 * ------------------------------------------------------------------ */

test("复用缓冲时原地更新而不是重新分配", () => {
    const geometry = createKaleidoGeometry(KALEIDO_SECTORS, 16);
    const positions = geometry.positions;

    updateKaleidoGeometry(geometry, baseOptions({ samples: 16 }));
    assert.equal(geometry.positions, positions, "缓冲对象应当是同一个");

    const afterFirst = [...positions];
    updateKaleidoGeometry(
        geometry,
        baseOptions({ samples: 16, phase: 0.5, rotation: 1.2 }),
    );
    assert.notDeepEqual([...positions], afterFirst, "数据应当被覆盖成新的");
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：KALEIDO_SECTOR_ANGLE 与 computeKaleidoRadii", async () => {
    const m = await import("./pure.ts");
    assert.ok(Math.abs(m.KALEIDO_SECTOR_ANGLE - Math.PI / 3) < 1e-9);
    const samples = new Float32Array([0, 0.5, -1]);
    const radii = m.computeKaleidoRadii(samples, 1);
    assert.equal(radii.length, 3);
    assert.ok(Math.abs(radii[0] - 0.42) < 1e-6);
    assert.ok(Math.abs(radii[1] - 0.92) < 1e-6);
    assert.ok(Math.abs(radii[2] - 1.42) < 1e-6);
    const out = new Float32Array(3);
    assert.equal(m.computeKaleidoRadii(samples, 1, 0, 0, out), out);
    const pulsed = m.computeKaleidoRadii(samples, 1, 1);
    assert.ok(pulsed[0] > radii[0], "节拍包络应把整圈往外推");
});
