import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildIcosphere,
    buildParticleField,
    deformIcosphere,
    isFrontFacing,
    projectScene,
    rotateParticles,
    sortFacesByDepth,
    type ISceneCamera,
} from "./pure.ts";

const camera: ISceneCamera = {
    yaw: 0.4,
    pitch: 0.3,
    focal: 3.2,
    radius: 100,
    centerX: 320,
    centerY: 200,
};

/** 取某个顶点的半径 */
function radiusOf(mesh: ReturnType<typeof buildIcosphere>, index: number) {
    return Math.hypot(
        mesh.vertices[index * 3],
        mesh.vertices[index * 3 + 1],
        mesh.vertices[index * 3 + 2],
    );
}

/* ------------------------------------------------------------------ *
 * buildIcosphere
 * ------------------------------------------------------------------ */

test("二十面体细分一次是 42 顶点 80 面 120 棱", () => {
    const mesh = buildIcosphere(1);
    assert.equal(mesh.vertices.length / 3, 42);
    assert.equal(mesh.faces.length / 3, 80);
    assert.equal(mesh.edges.length / 2, 120);
});

test("不细分的二十面体是 12 顶点 20 面 30 棱", () => {
    const mesh = buildIcosphere(0);
    assert.equal(mesh.vertices.length / 3, 12);
    assert.equal(mesh.faces.length / 3, 20);
    assert.equal(mesh.edges.length / 2, 30);
});

test("所有顶点都在单位球面上", () => {
    const mesh = buildIcosphere(1);
    for (let i = 0; i < mesh.vertices.length / 3; i++) {
        const radius = radiusOf(mesh, i);
        assert.ok(Math.abs(radius - 1) < 1e-5, `顶点 ${i} 半径 ${radius}`);
    }
});

test("面与棱的索引都落在顶点范围内", () => {
    const mesh = buildIcosphere(1);
    const vertexCount = mesh.vertices.length / 3;
    for (const index of mesh.faces) {
        assert.ok(index >= 0 && index < vertexCount);
    }
    for (const index of mesh.edges) {
        assert.ok(index >= 0 && index < vertexCount);
    }
});

/* ------------------------------------------------------------------ *
 * deformIcosphere
 * ------------------------------------------------------------------ */

test("频谱能量会把顶点往外推", () => {
    const mesh = buildIcosphere(1);
    const profile = new Float32Array(64);

    deformIcosphere(mesh, profile, 0, 0);
    const quietMax = Math.max(
        ...Array.from({ length: mesh.vertices.length / 3 }, (_, i) =>
            radiusOf(mesh, i),
        ),
    );

    profile.fill(1);
    deformIcosphere(mesh, profile, 0, 0);
    const loudMax = Math.max(
        ...Array.from({ length: mesh.vertices.length / 3 }, (_, i) =>
            radiusOf(mesh, i),
        ),
    );

    assert.ok(loudMax > quietMax);
});

test("节拍会让整体膨胀", () => {
    const mesh = buildIcosphere(1);
    const profile = new Float32Array(64).fill(0.5);

    deformIcosphere(mesh, profile, 1.23, 0);
    const calm = Math.max(
        ...Array.from({ length: mesh.vertices.length / 3 }, (_, i) =>
            radiusOf(mesh, i),
        ),
    );
    deformIcosphere(mesh, profile, 1.23, 1);
    const hit = Math.max(
        ...Array.from({ length: mesh.vertices.length / 3 }, (_, i) =>
            radiusOf(mesh, i),
        ),
    );

    assert.ok(hit > calm);
});

test("形变不会累积误差（基准方向不变）", () => {
    const mesh = buildIcosphere(1);
    const profile = new Float32Array(64).fill(0.7);
    deformIcosphere(mesh, profile, 2.5, 0.3);
    const first = Array.from(mesh.vertices);
    deformIcosphere(mesh, profile, 2.5, 0.3);
    assert.deepEqual(Array.from(mesh.vertices), first);
});

/**
 * 表面那层流动的波纹也由能量决定。
 *
 * 安静的时候球面应当是光滑的 —— 球体上如果一直有涟漪在跑，
 * 那就是「跟音乐没有关联，只是按自己的节奏在行动」。
 */
test("表面波纹在安静时几乎不出现，有能量时才明显", () => {
    const mesh = buildIcosphere(1);
    const quietProfile = new Float32Array(64);
    const loudProfile = new Float32Array(64).fill(1);

    // 同一时刻的两个相位，看顶点半径的差异有多大
    const spreadOf = (profile: Float32Array) => {
        deformIcosphere(mesh, profile, 0, 0);
        const a = Array.from(
            { length: mesh.vertices.length / 3 },
            (_, i) => radiusOf(mesh, i),
        );
        deformIcosphere(mesh, profile, 0.37, 0);
        const b = Array.from(
            { length: mesh.vertices.length / 3 },
            (_, i) => radiusOf(mesh, i),
        );
        let max = 0;
        for (let i = 0; i < a.length; i++) {
            max = Math.max(max, Math.abs(a[i] - b[i]));
        }
        return max;
    };

    assert.ok(
        spreadOf(loudProfile) > spreadOf(quietProfile) * 3,
        "有能量时表面波纹应当明显得多",
    );
});

/* ------------------------------------------------------------------ *
 * projectScene
 * ------------------------------------------------------------------ */

test("投影结果都是有限数", () => {
    const mesh = buildIcosphere(1);
    const projection = projectScene(mesh.vertices, mesh.vertices.length / 3, camera);
    for (const value of projection.screen) {
        assert.ok(Number.isFinite(value));
    }
    for (const value of projection.depths) {
        assert.ok(Number.isFinite(value));
    }
});

test("透视让近处的顶点更大", () => {
    const vertices = new Float32Array([0, 0, -1, 0, 0, 1]);
    const projection = projectScene(vertices, 2, camera);
    const nearScale = Math.abs(projection.screen[0] - camera.centerX);
    const farScale = Math.abs(projection.screen[2] - camera.centerX);
    assert.ok(nearScale > farScale);
});

test("深度：z 越负越近", () => {
    const vertices = new Float32Array([0, 0, -1, 0, 0, 1]);
    const projection = projectScene(vertices, 2, camera);
    assert.ok(projection.depths[0] < projection.depths[1]);
});

/* ------------------------------------------------------------------ *
 * sortFacesByDepth / isFrontFacing
 * ------------------------------------------------------------------ */

test("面按深度从远到近排序，且不漏面", () => {
    const mesh = buildIcosphere(1);
    const projection = projectScene(
        mesh.vertices,
        mesh.vertices.length / 3,
        camera,
    );
    const order = sortFacesByDepth(mesh, projection);
    assert.equal(order.length, mesh.faces.length / 3);

    const average = (face: number) => {
        const a = mesh.faces[face * 3];
        const b = mesh.faces[face * 3 + 1];
        const c = mesh.faces[face * 3 + 2];
        return (
            (projection.depths[a] +
                projection.depths[b] +
                projection.depths[c]) /
            3
        );
    };
    for (let i = 1; i < order.length; i++) {
        assert.ok(
            average(order[i - 1]) >= average(order[i]) - 1e-6,
            "必须是降序（远的在前）",
        );
    }
});

test("正反面判定：既有正面也有背面", () => {
    const mesh = buildIcosphere(1);
    const projection = projectScene(
        mesh.vertices,
        mesh.vertices.length / 3,
        camera,
    );
    let front = 0;
    let back = 0;
    for (let i = 0; i < mesh.faces.length / 3; i++) {
        if (isFrontFacing(mesh, projection, i)) {
            front++;
        } else {
            back++;
        }
    }
    assert.ok(front > 0 && back > 0);
});

/* ------------------------------------------------------------------ *
 * 粒子场
 * ------------------------------------------------------------------ */

test("粒子数量与半径范围正确", () => {
    const field = buildParticleField(120, 42);
    assert.equal(field.count, 120);
    for (let i = 0; i < field.count; i++) {
        const radius = Math.hypot(
            field.positions[i * 3],
            field.positions[i * 3 + 1],
            field.positions[i * 3 + 2],
        );
        assert.ok(radius >= 1.69 && radius <= 2.61, `粒子 ${i} 半径 ${radius}`);
    }
});

test("同一个种子生成的粒子场完全一致", () => {
    const a = buildParticleField(32, 7);
    const b = buildParticleField(32, 7);
    assert.deepEqual(Array.from(a.positions), Array.from(b.positions));
    assert.deepEqual(Array.from(a.speeds), Array.from(b.speeds));
});

test("粒子自转只改变角度，不改变半径", () => {
    const field = buildParticleField(16, 3);
    const out = new Float32Array(field.count * 3);
    rotateParticles(field, 5.5, out);
    for (let i = 0; i < field.count; i++) {
        const before = Math.hypot(
            field.positions[i * 3],
            field.positions[i * 3 + 1],
            field.positions[i * 3 + 2],
        );
        const after = Math.hypot(
            out[i * 3],
            out[i * 3 + 1],
            out[i * 3 + 2],
        );
        assert.ok(Math.abs(before - after) < 1e-4);
    }
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：faceNormal 返回单位视空间法线", async () => {
    const m = await import("./pure.ts");
    const mesh = { faces: [0, 1, 2] };
    const projection = { view: [0, 0, 0, 1, 0, 0, 0, 1, 0] };
    const n = m.faceNormal(
        mesh as unknown as Parameters<typeof m.faceNormal>[0],
        projection as unknown as Parameters<typeof m.faceNormal>[1],
        0,
    );
    assert.equal(n.length, 3);
    assert.ok(Math.abs(Math.hypot(n[0], n[1], n[2]) - 1) < 1e-6);
    assert.ok(Math.abs(n[2] - 1) < 1e-6, "xy 平面三角形应朝向 +z");
});
