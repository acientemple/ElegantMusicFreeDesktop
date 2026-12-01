import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildGridEdges,
    computeWireframeGeometry,
    createWireframeGeometry,
    resolveGridSize,
    sampleSpectrumProfile,
    updateWireframeGeometry,
} from "./pure.ts";

/** 造一份只有指定 bin 有能量的频谱 */
function makeSpectrum(binCount: number, peakBin: number, value: number) {
    const frequency = new Uint8Array(binCount);
    frequency[peakBin] = value;
    return frequency;
}

/** 通用入参 */
function baseOptions(overrides: Record<string, unknown> = {}) {
    return {
        rows: 8,
        cols: 16,
        profile: new Float32Array(16),
        width: 480,
        height: 300,
        rotation: 0,
        pitch: 0.42,
        amplitude: 60,
        time: 0,
        beat: 0,
        ...overrides,
    } as Parameters<typeof computeWireframeGeometry>[0];
}

/* ------------------------------------------------------------------ *
 * resolveGridSize
 * ------------------------------------------------------------------ */

test("网格分辨率随画布尺寸变化", () => {
    const small = resolveGridSize(320, 240);
    const large = resolveGridSize(1920, 1080);
    assert.ok(large.cols >= small.cols);
    assert.ok(large.rows >= small.rows);
});

test("网格分辨率有上下限，不会失控", () => {
    const tiny = resolveGridSize(10, 10);
    assert.ok(tiny.cols >= 10 && tiny.rows >= 8);

    const huge = resolveGridSize(7680, 4320);
    assert.ok(huge.cols <= 48 && huge.rows <= 30);
    // 顶点数上限 1440 —— 网页版是页内浮层，手机上也不能拖垮帧率
    assert.ok(huge.cols * huge.rows <= 1440);
});

/* ------------------------------------------------------------------ *
 * sampleSpectrumProfile
 * ------------------------------------------------------------------ */

test("频谱采样返回每列一个 0..1 的能量", () => {
    const frequency = makeSpectrum(256, 10, 255);
    const profile = sampleSpectrumProfile(frequency, 16);
    assert.equal(profile.length, 16);
    for (const value of profile) {
        assert.ok(value >= 0 && value <= 1);
    }
    assert.ok(Math.max(...profile) > 0.9);
});

test("低频落在横向偏左（u^1.6 偏置）", () => {
    const frequency = makeSpectrum(256, 10, 255);
    const profile = sampleSpectrumProfile(frequency, 16);
    const peakColumn = profile.indexOf(Math.max(...profile));
    assert.ok(peakColumn >= 0);
    assert.ok(peakColumn < 8, "低频应当落在横向偏左");
});

test("频谱采样取邻域最大值，不会正好落在谷里", () => {
    const frequency = new Uint8Array(256);
    frequency[5] = 200;
    const profile = sampleSpectrumProfile(frequency, 32);
    const nonZero = [...profile].filter((v) => v > 0);
    assert.ok(nonZero.length >= 1);
    assert.ok(Math.max(...profile) > 0.7);
});

test("空频谱采样出全 0", () => {
    const profile = sampleSpectrumProfile(new Uint8Array(0), 16);
    assert.equal(profile.length, 16);
    assert.ok([...profile].every((v) => v === 0));
});

test("频谱采样的列数为 0 时返回空数组", () => {
    const profile = sampleSpectrumProfile(new Uint8Array(256), 0);
    assert.equal(profile.length, 0);
});

/* ------------------------------------------------------------------ *
 * buildGridEdges
 * ------------------------------------------------------------------ */

test("边数量等于横向边加纵向边", () => {
    const edges = buildGridEdges(8, 16);
    const expected = 8 * 15 + 16 * 7;
    assert.equal(edges.length, expected * 2);
});

test("边索引都落在顶点范围内", () => {
    const rows = 6;
    const cols = 9;
    const edges = buildGridEdges(rows, cols);
    const vertexCount = rows * cols;
    for (const index of edges) {
        assert.ok(index >= 0 && index < vertexCount);
    }
});

test("网格太小时没有边", () => {
    assert.equal(buildGridEdges(1, 10).length, 0);
    assert.equal(buildGridEdges(10, 1).length, 0);
});

/* ------------------------------------------------------------------ *
 * computeWireframeGeometry
 * ------------------------------------------------------------------ */

test("投影结果都是有限数，不会出现 NaN", () => {
    const geometry = computeWireframeGeometry(baseOptions());
    for (const value of geometry.positions) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of geometry.depths) {
        assert.ok(Number.isFinite(value));
    }
});

test("深度系数落在 0..1 之间，近处小远处大", () => {
    const rows = 8;
    const cols = 16;
    const geometry = computeWireframeGeometry(baseOptions({ rows, cols }));

    // 第 0 行是最近的一行，第 rows-1 行是最远的一行
    const near = geometry.depths[0];
    const far = geometry.depths[(rows - 1) * cols];
    assert.ok(near >= 0 && near <= 1);
    assert.ok(far >= 0 && far <= 1);
    assert.ok(near < far);
});

test("频谱能量确实在驱动顶点高度", () => {
    const quiet = computeWireframeGeometry(baseOptions());
    const loud = computeWireframeGeometry(
        baseOptions({ profile: new Float32Array(16).fill(1) }),
    );

    // 最近的一行：能量越大顶点越高（屏幕 y 越小）
    const avgNear = (geometry: { positions: Float32Array }) => {
        let sum = 0;
        for (let col = 0; col < 16; col++) {
            sum += geometry.positions[col * 2 + 1];
        }
        return sum / 16;
    };
    assert.ok(avgNear(loud) < avgNear(quiet));
});

test("同一入参算两遍结果一致（没有隐藏状态）", () => {
    const options = baseOptions({
        profile: new Float32Array(16).fill(0.5),
        time: 3.5,
    });
    const first = computeWireframeGeometry(options);
    const second = computeWireframeGeometry(options);
    assert.deepEqual([...first.positions], [...second.positions]);
});

test("节拍让顶点整体抬高", () => {
    const quiet = computeWireframeGeometry(baseOptions());
    const beat = computeWireframeGeometry(baseOptions({ beat: 1 }));
    const avgNear = (geometry: { positions: Float32Array }) => {
        let sum = 0;
        for (let col = 0; col < 16; col++) {
            sum += geometry.positions[col * 2 + 1];
        }
        return sum / 16;
    };
    assert.ok(avgNear(beat) < avgNear(quiet));
});

test("网格退化时不抛异常", () => {
    const geometry = computeWireframeGeometry(
        baseOptions({ rows: 1, cols: 1, width: 0, height: 0 }),
    );
    assert.equal(geometry.vertexCount, 1);
    assert.equal(geometry.edges.length, 0);
});

/* ------------------------------------------------------------------ *
 * 缓冲复用
 * ------------------------------------------------------------------ */

test("复用缓冲时原地更新而不是重新分配", () => {
    const geometry = createWireframeGeometry(8, 16);
    const positions = geometry.positions;

    updateWireframeGeometry(
        geometry,
        baseOptions({ profile: new Float32Array(16).fill(1) }),
    );
    assert.equal(geometry.positions, positions, "缓冲对象应当是同一个");

    const afterFirst = [...positions];
    updateWireframeGeometry(
        geometry,
        baseOptions({ profile: new Float32Array(16), time: 9 }),
    );
    assert.notDeepEqual([...positions], afterFirst, "数据应当被覆盖成新的");
});
