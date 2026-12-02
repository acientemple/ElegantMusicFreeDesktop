/**
 * 三维场景（scenery）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../scenery.ts`，它只负责「调这里的数学 + 画画」。
 */

/** 三维网格（多面体） */
export interface ISceneMesh {
    /** 基准方向（单位球面），形变时读它，保证可以反复形变而不累积误差 */
    directions: Float32Array;
    /** 形变后的顶点：[x, y, z, ...] */
    vertices: Float32Array;
    /** 面：每三个索引一个三角形 */
    faces: Int32Array;
    /** 棱：每两个索引一条边 */
    edges: Int32Array;
}

/** 粒子场 */
export interface IParticleField {
    /** 基准位置：[x, y, z, ...] */
    positions: Float32Array;
    /** 每个粒子的绕 Y 轴角速度（rad/s） */
    speeds: Float32Array;
    /** 每个粒子的初始相位 */
    phases: Float32Array;
    /** 粒子数 */
    count: number;
}

/** 相机 */
export interface ISceneCamera {
    /** 偏航角（绕 Y 轴） */
    yaw: number;
    /** 俯仰角（绕 X 轴） */
    pitch: number;
    /** 焦距，越大越接近正交投影 */
    focal: number;
    /** 物体半径（世界单位）到屏幕像素的换算 */
    radius: number;
    /** 画面中心 */
    centerX: number;
    centerY: number;
}

/** 投影结果 */
export interface ISceneProjection {
    /** 屏幕坐标：[x, y, ...] */
    screen: Float32Array;
    /** 视空间深度：负 = 靠近相机，正 = 远离 */
    depths: Float32Array;
    /** 视空间坐标：[x, y, z, ...]，用来算面法线 */
    view: Float32Array;
}

/** 黄金比例，构造正二十面体用 */
const GOLDEN = (1 + Math.sqrt(5)) / 2;
const TWO_PI = Math.PI * 2;

function normalize(x: number, y: number, z: number): [number, number, number] {
    const len = Math.hypot(x, y, z) || 1;
    return [x / len, y / len, z / len];
}

/**
 * 构造正二十面体（可细分）。
 *
 * subdivisions=1 → 42 顶点 / 80 面 / 120 棱（欧拉公式 V − E + F = 2）。
 * 再细分收益不大：Canvas 2D 的填充描边成本是线性的，而面数会翻四倍。
 */
export function buildIcosphere(subdivisions = 1): ISceneMesh {
    const t = GOLDEN;
    const vertices: [number, number, number][] = [
        [-1, t, 0],
        [1, t, 0],
        [-1, -t, 0],
        [1, -t, 0],
        [0, -1, t],
        [0, 1, t],
        [0, -1, -t],
        [0, 1, -t],
        [t, 0, -1],
        [t, 0, 1],
        [-t, 0, -1],
        [-t, 0, 1],
    ].map(([x, y, z]) => normalize(x, y, z));

    let faces: number[][] = [
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];

    for (let level = 0; level < subdivisions; level++) {
        const midCache = new Map<string, number>();
        const midpoint = (a: number, b: number): number => {
            const key = a < b ? `${a}_${b}` : `${b}_${a}`;
            const cached = midCache.get(key);
            if (cached !== undefined) {
                return cached;
            }
            const va = vertices[a];
            const vb = vertices[b];
            const mid = normalize(
                va[0] + vb[0],
                va[1] + vb[1],
                va[2] + vb[2],
            );
            vertices.push(mid);
            const index = vertices.length - 1;
            midCache.set(key, index);
            return index;
        };

        const next: number[][] = [];
        for (const [a, b, c] of faces) {
            const ab = midpoint(a, b);
            const bc = midpoint(b, c);
            const ca = midpoint(c, a);
            next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        faces = next;
    }

    const directions = new Float32Array(vertices.length * 3);
    vertices.forEach((v, i) => {
        directions[i * 3] = v[0];
        directions[i * 3 + 1] = v[1];
        directions[i * 3 + 2] = v[2];
    });

    const faceArray = new Int32Array(faces.length * 3);
    faces.forEach((f, i) => {
        faceArray[i * 3] = f[0];
        faceArray[i * 3 + 1] = f[1];
        faceArray[i * 3 + 2] = f[2];
    });

    // 棱由面去重得到
    const seen = new Set<string>();
    const edges: number[] = [];
    for (const [a, b, c] of faces) {
        for (const [x, y] of [
            [a, b],
            [b, c],
            [c, a],
        ]) {
            const key = x < y ? `${x}_${y}` : `${y}_${x}`;
            if (!seen.has(key)) {
                seen.add(key);
                edges.push(x, y);
            }
        }
    }

    return {
        directions,
        vertices: directions.slice(),
        faces: faceArray,
        edges: new Int32Array(edges),
    };
}

/**
 * 构造粒子场。
 *
 * 固定种子 → 每次运行分布一致（不然每次切歌粒子都换位置会很跳）。
 */
export function buildParticleField(count: number, seed: number): IParticleField {
    let state = (seed >>> 0) || 1;
    const random = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
    };

    const positions = new Float32Array(Math.max(0, count) * 3);
    const speeds = new Float32Array(Math.max(0, count));
    const phases = new Float32Array(Math.max(0, count));

    for (let i = 0; i < count; i++) {
        // 球壳上的随机方向
        const u = random() * 2 - 1;
        const theta = random() * TWO_PI;
        const ring = Math.sqrt(Math.max(0, 1 - u * u));
        const radius = 1.7 + random() * 0.9;
        positions[i * 3] = Math.cos(theta) * ring * radius;
        positions[i * 3 + 1] = u * radius;
        positions[i * 3 + 2] = Math.sin(theta) * ring * radius;
        speeds[i] = 0.15 + random() * 0.5;
        phases[i] = random() * TWO_PI;
    }

    return { positions, speeds, phases, count: Math.max(0, count) };
}

/**
 * 按频谱给多面体做径向形变（就地写入 vertices）。
 *
 * 能量按顶点的**方位角**取：不同方位对应不同频段，于是低频在一侧鼓包、
 * 高频在另一侧鼓包，整个球体像被音频捏出来的。
 */
export function deformIcosphere(
    mesh: ISceneMesh,
    profile: Float32Array,
    time: number,
    beat: number,
): void {
    const { directions, vertices } = mesh;
    const count = directions.length / 3;

    for (let i = 0; i < count; i++) {
        const dx = directions[i * 3];
        const dy = directions[i * 3 + 1];
        const dz = directions[i * 3 + 2];

        const azimuth = Math.atan2(dz, dx);
        const u = azimuth / TWO_PI + 0.5;
        const energy =
            profile.length > 0
                ? profile[Math.min(profile.length - 1, Math.floor(u * profile.length))]
                : 0;
        // 赤道鼓得多、极点收得住，形状更像「有腰身的球」
        const equator = 0.55 + 0.45 * (1 - Math.abs(dy));
        const wave = 0.5 + 0.5 * Math.sin(azimuth * 3 + time * 2.2);
        // 表面那层流动的波纹也由能量决定：
        // 安静的时候球面是光滑的，有声音才被「吹」出涟漪。
        const ripple = wave * 0.14 * (0.08 + energy * 1.6);
        const radius = 1 + energy * 0.8 * equator + ripple + beat * 0.12;

        vertices[i * 3] = dx * radius;
        vertices[i * 3 + 1] = dy * radius;
        vertices[i * 3 + 2] = dz * radius;
    }
}

/**
 * 透视投影：先偏航再俯仰，最后做透视缩放。
 *
 * 相机在 z = −focal 处朝 +z 看，所以 z 越小（越负）越近、越大。
 */
export function projectScene(
    vertices: Float32Array,
    count: number,
    camera: ISceneCamera,
): ISceneProjection {
    const screen = new Float32Array(count * 2);
    const depths = new Float32Array(count);
    const view = new Float32Array(count * 3);

    const cosYaw = Math.cos(camera.yaw);
    const sinYaw = Math.sin(camera.yaw);
    const cosPitch = Math.cos(camera.pitch);
    const sinPitch = Math.sin(camera.pitch);

    for (let i = 0; i < count; i++) {
        const x = vertices[i * 3];
        const y = vertices[i * 3 + 1];
        const z = vertices[i * 3 + 2];

        // 绕 Y 轴偏航
        const rx = x * cosYaw + z * sinYaw;
        const rz = -x * sinYaw + z * cosYaw;
        // 绕 X 轴俯仰
        const ry = y * cosPitch - rz * sinPitch;
        const rzz = y * sinPitch + rz * cosPitch;

        const scale = camera.focal / (camera.focal + rzz);

        screen[i * 2] = camera.centerX + rx * scale * camera.radius;
        screen[i * 2 + 1] = camera.centerY - ry * scale * camera.radius;
        depths[i] = rzz;
        view[i * 3] = rx;
        view[i * 3 + 1] = ry;
        view[i * 3 + 2] = rzz;
    }

    return { screen, depths, view };
}

/**
 * 粒子按各自的角速度绕 Y 轴自转（就地写入 out）。
 */
export function rotateParticles(
    field: IParticleField,
    time: number,
    out: Float32Array,
): Float32Array {
    const { positions, speeds, phases, count } = field;
    for (let i = 0; i < count; i++) {
        const angle = phases[i] + speeds[i] * time;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const x = positions[i * 3];
        const z = positions[i * 3 + 2];
        out[i * 3] = x * cos - z * sin;
        out[i * 3 + 1] = positions[i * 3 + 1];
        out[i * 3 + 2] = x * sin + z * cos;
    }
    return out;
}

/**
 * 面按平均深度排序，**远的在前**（画家算法：先画远的，后画近的盖住它）。
 */
export function sortFacesByDepth(
    mesh: ISceneMesh,
    projection: ISceneProjection,
): Int32Array {
    const faceCount = mesh.faces.length / 3;
    const averages = new Float32Array(faceCount);
    const order: number[] = [];

    for (let i = 0; i < faceCount; i++) {
        const a = mesh.faces[i * 3];
        const b = mesh.faces[i * 3 + 1];
        const c = mesh.faces[i * 3 + 2];
        averages[i] =
            (projection.depths[a] + projection.depths[b] + projection.depths[c]) /
            3;
        order.push(i);
    }

    order.sort((p, q) => averages[q] - averages[p]);
    return Int32Array.from(order);
}

/**
 * 这个面是不是朝向相机。
 *
 * 相机在 z = −focal 处朝 +z 看，所以视空间法线的 z 分量为负才是正面。
 */
export function isFrontFacing(
    mesh: ISceneMesh,
    projection: ISceneProjection,
    faceIndex: number,
): boolean {
    const normal = faceNormal(mesh, projection, faceIndex);
    return normal[2] < 0;
}

/**
 * 面在视空间里的法线（单位化）。
 *
 * 用来做背面剔除与光照着色。
 */
export function faceNormal(
    mesh: ISceneMesh,
    projection: ISceneProjection,
    faceIndex: number,
): [number, number, number] {
    const a = mesh.faces[faceIndex * 3];
    const b = mesh.faces[faceIndex * 3 + 1];
    const c = mesh.faces[faceIndex * 3 + 2];

    const ax = projection.view[b * 3] - projection.view[a * 3];
    const ay = projection.view[b * 3 + 1] - projection.view[a * 3 + 1];
    const az = projection.view[b * 3 + 2] - projection.view[a * 3 + 2];
    const bx = projection.view[c * 3] - projection.view[a * 3];
    const by = projection.view[c * 3 + 1] - projection.view[a * 3 + 1];
    const bz = projection.view[c * 3 + 2] - projection.view[a * 3 + 2];

    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;

    const length = Math.hypot(nx, ny, nz) || 1;
    return [nx / length, ny / length, nz / length];
}
