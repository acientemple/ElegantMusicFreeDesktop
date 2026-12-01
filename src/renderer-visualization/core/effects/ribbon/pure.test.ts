import { test } from "node:test";
import assert from "node:assert/strict";
import {
    computeRibbonGeometry,
    createRibbonGeometry,
    readWaveform,
    resolveRibbonGrid,
    ribbonDepthAlpha,
    sampleWaveformSegment,
    updateRibbonGeometry,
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
        width: 480,
        height: 300,
        yaw: 0.2,
        pitch: -0.17,
        focal: 380,
        amplitude: 60,
        depthRange: 480,
        ribbonWidth: 560,
        scroll: 0,
        colStep: 4,
        rowStep: 1,
        ...overrides,
    } as Parameters<typeof computeRibbonGeometry>[0];
}

/* ------------------------------------------------------------------ *
 * resolveRibbonGrid
 * ------------------------------------------------------------------ */

test("网格分辨率随画布尺寸变化且有上下限", () => {
    const small = resolveRibbonGrid(320, 240);
    const large = resolveRibbonGrid(1920, 1080);
    assert.ok(large.cols >= small.cols);
    assert.ok(large.rows >= small.rows);

    // 顶点数上限 1536 —— 可视化窗口可能是页内浮层
    const huge = resolveRibbonGrid(7680, 4320);
    assert.ok(huge.cols <= 64 && huge.rows <= 24);
    assert.ok(huge.cols * huge.rows <= 1536);
});

/* ------------------------------------------------------------------ *
 * 波形采样
 * ------------------------------------------------------------------ */

test("波形采样落在 -1..1 之间", () => {
    const values = sampleWaveformSegment(loudWaveform(), 32, 0);
    assert.equal(values.length, 32);
    for (const value of values) {
        assert.ok(Number.isFinite(value));
        assert.ok(value >= -1 && value <= 1);
    }
});

test("波形采样可以环绕读取，不会越界", () => {
    const wave = new Uint8Array([0, 64, 128, 192, 255]);
    assert.ok(Number.isFinite(readWaveform(wave, wave.length * 3 + 1)));
    assert.ok(Number.isFinite(readWaveform(wave, -7)));
});

test("空波形不抛异常", () => {
    const values = sampleWaveformSegment(new Uint8Array(0), 16, 0);
    assert.equal(values.length, 16);
    for (const value of values) {
        assert.equal(value, 0);
    }
});

/* ------------------------------------------------------------------ *
 * 深度雾化
 * ------------------------------------------------------------------ */

test("深度雾化：近处亮、远处暗", () => {
    const near = ribbonDepthAlpha(0);
    const far = ribbonDepthAlpha(1);
    assert.ok(near > far);
    assert.ok(near <= 1 && far >= 0);
    // 越界输入要夹住
    assert.equal(ribbonDepthAlpha(-5), ribbonDepthAlpha(0));
    assert.equal(ribbonDepthAlpha(5), ribbonDepthAlpha(1));
});

/* ------------------------------------------------------------------ *
 * computeRibbonGeometry
 * ------------------------------------------------------------------ */

test("投影坐标都是有限数，不会出现 NaN", () => {
    const geometry = computeRibbonGeometry(baseOptions({ rows: 12, cols: 16 }));
    for (const value of geometry.positions) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of geometry.depths) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of geometry.heights) {
        assert.ok(Number.isFinite(value));
    }
});

test("深度系数落在 0..1 之间，近处小远处大", () => {
    const rows = 10;
    const cols = 8;
    const geometry = computeRibbonGeometry(baseOptions({ rows, cols }));

    for (const depth of geometry.depths) {
        assert.ok(depth >= 0 && depth <= 1);
    }
    // 第 0 行是最近的一行，最后一行是最远的一行
    const near = geometry.depths[0];
    const far = geometry.depths[(rows - 1) * cols];
    assert.ok(near < far);
});

test("波形能量确实在影响高度", () => {
    const silent = computeRibbonGeometry(
        baseOptions({ waveform: new Uint8Array(256).fill(128) }),
    );
    const loud = computeRibbonGeometry(baseOptions());

    const peak = (geometry: { heights: Float32Array }) => {
        let max = 0;
        for (const height of geometry.heights) {
            max = Math.max(max, Math.abs(height));
        }
        return max;
    };
    assert.ok(peak(loud) > peak(silent));
});

test("节拍让波形炸高", () => {
    const quiet = computeRibbonGeometry(baseOptions({ pulse: 0 }));
    const beat = computeRibbonGeometry(baseOptions({ pulse: 1 }));

    const peak = (geometry: { heights: Float32Array }) => {
        let max = 0;
        for (const height of geometry.heights) {
            max = Math.max(max, Math.abs(height));
        }
        return max;
    };
    assert.ok(peak(beat) > peak(quiet));
});

test("zoom 让带子朝观众冲过来（离画面中心更远）", () => {
    const normal = computeRibbonGeometry(baseOptions({ zoom: 1 }));
    const pushed = computeRibbonGeometry(baseOptions({ zoom: 1.5 }));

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
    const options = baseOptions({ scroll: 12.5, yaw: -0.4 });
    const first = computeRibbonGeometry(options);
    const second = computeRibbonGeometry(options);
    assert.deepEqual([...first.positions], [...second.positions]);
});

test("滚动会让带子动起来", () => {
    const still = computeRibbonGeometry(baseOptions({ scroll: 0 }));
    const moved = computeRibbonGeometry(baseOptions({ scroll: 20 }));
    assert.notDeepEqual([...still.positions], [...moved.positions]);
});

test("退化入参不抛异常", () => {
    const geometry = computeRibbonGeometry(
        baseOptions({ rows: 1, cols: 1, width: 0, height: 0 }),
    );
    assert.equal(geometry.vertexCount, 1);
    for (const value of geometry.positions) {
        assert.ok(Number.isFinite(value));
    }
});

/* ------------------------------------------------------------------ *
 * 缓冲复用
 * ------------------------------------------------------------------ */

test("复用缓冲时原地更新而不是重新分配", () => {
    const geometry = createRibbonGeometry(8, 12);
    const positions = geometry.positions;

    updateRibbonGeometry(geometry, baseOptions());
    assert.equal(geometry.positions, positions, "缓冲对象应当是同一个");

    const afterFirst = [...positions];
    updateRibbonGeometry(geometry, baseOptions({ scroll: 33 }));
    assert.notDeepEqual([...positions], afterFirst, "数据应当被覆盖成新的");
});
