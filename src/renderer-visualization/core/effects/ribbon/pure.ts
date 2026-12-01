/**
 * 声波光带（ribbon）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../ribbon.ts`，它只负责「调这里的数学 + 画画」。
 */

import { clamp } from "../shared/pure.ts";

/**
 * 网格分辨率。
 *
 * 上限是硬约束：顶点 ≤ 1536 —— 可视化窗口可能是页内浮层，
 * 手机竖屏时画布又高又窄，不设上限会直接拖垮帧率。
 */
export interface IRibbonGrid {
    /** 纵深方向的行数（每行一个深度切片） */
    rows: number;
    /** 横向的列数（每列对应一个波形采样） */
    cols: number;
}

/**
 * 按画布尺寸决定网格分辨率。
 */
export function resolveRibbonGrid(width: number, height: number): IRibbonGrid {
    const cols = clamp(Math.round(width / 8), 16, 64);
    const rows = clamp(Math.round(height / 14), 12, 24);
    return { rows, cols };
}

/**
 * 读波形上的一个点（线性插值 + 环绕），返回 -1..1。
 *
 * 位置可以是任意实数，超出数组长度会自动绕回，
 * 效果本体靠它让波形内容沿着带子流动而不出现接缝。
 */
export function readWaveform(waveform: Uint8Array, position: number): number {
    if (!waveform || waveform.length === 0) {
        return 0;
    }
    const length = waveform.length;
    const wrapped = ((position % length) + length) % length;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % length;
    const t = wrapped - i0;
    const a = (waveform[i0] - 128) / 128;
    const b = (waveform[i1] - 128) / 128;
    return a + (b - a) * t;
}

/**
 * 取一段波形采样（-1..1）。
 *
 * `offset` 是浮点起点，可以超出数组长度（会自动环绕）。
 */
export function sampleWaveformSegment(
    waveform: Uint8Array,
    count: number,
    offset = 0,
    out?: Float32Array,
): Float32Array {
    const values = out ?? new Float32Array(Math.max(0, count));
    if (count <= 0 || !waveform || waveform.length === 0) {
        return values;
    }
    const step = waveform.length / Math.max(1, count);
    for (let i = 0; i < count; i++) {
        values[i] = readWaveform(waveform, offset + i * step);
    }
    return values;
}

/**
 * 深度系数 → 透明度系数（0 远 .. 1 近）。
 *
 * 近处亮、远处淡，这就是「深度雾化」。
 */
export function ribbonDepthAlpha(depth: number): number {
    const fade = 1 - clamp(depth, 0, 1);
    return 0.1 + 0.78 * fade * fade;
}

/** 声波光带一帧的几何 */
export interface IRibbonGeometry {
    /** 屏幕坐标：[x0, y0, ...]，长度 = 顶点数 × 2 */
    positions: Float32Array;
    /** 每个顶点的深度系数：0 = 最近，1 = 最远 */
    depths: Float32Array;
    /** 每个顶点的高度（世界单位） */
    heights: Float32Array;
    /** 行数（纵深切片数） */
    rows: number;
    /** 列数（波形采样数） */
    cols: number;
    /** 顶点数 */
    vertexCount: number;
}

/** 计算几何的入参 */
export interface IRibbonOptions {
    /** 波形数据 */
    waveform: Uint8Array;
    /** 纵深方向的行数（只被 `computeRibbonGeometry` 用到） */
    rows?: number;
    /** 横向的列数（只被 `computeRibbonGeometry` 用到） */
    cols?: number;
    /** 画布宽（CSS 像素） */
    width: number;
    /** 画布高（CSS 像素） */
    height: number;
    /** 绕 Y 轴的偏航角（弧度） */
    yaw: number;
    /** 绕 X 轴的俯仰角（弧度） */
    pitch: number;
    /** 焦距，越大越接近正交投影 */
    focal: number;
    /** 波形起伏的高度振幅（世界单位） */
    amplitude: number;
    /** 纵深跨度（世界单位） */
    depthRange: number;
    /** 带子的横向宽度（世界单位） */
    ribbonWidth: number;
    /** 采样滚动量（波形内容沿着带子流动） */
    scroll: number;
    /** 相邻列之间的采样步进 */
    colStep?: number;
    /** 相邻深度行之间的采样步进（制造斜向流动） */
    rowStep?: number;
    /** 节拍包络 0..1 */
    pulse?: number;
    /** 冲击推近系数：1 = 无冲击 */
    zoom?: number;
}

/**
 * 分配一份几何缓冲。
 *
 * 每帧重新 new Float32Array 会在 60fps 下制造可观的 GC 压力，
 * 所以缓冲由调用方持有、尺寸不变时复用。
 */
export function createRibbonGeometry(rows: number, cols: number): IRibbonGeometry {
    const rowCount = Math.max(0, Math.floor(rows));
    const colCount = Math.max(0, Math.floor(cols));
    const vertexCount = rowCount * colCount;
    return {
        positions: new Float32Array(vertexCount * 2),
        depths: new Float32Array(vertexCount),
        heights: new Float32Array(vertexCount),
        rows: rowCount,
        cols: colCount,
        vertexCount,
    };
}

/**
 * 把顶点算出来并写进几何缓冲（原地覆盖）。
 *
 * 顶点高度 = 波形采样；行是纵深（Z），列是横向（X）。
 * 相邻深度行错开一个采样，于是波峰像波浪一样斜着朝观众推进来；
 * 再经偏航、俯仰与透视投影落到屏幕上。
 */
export function updateRibbonGeometry(
    geometry: IRibbonGeometry,
    options: IRibbonOptions,
): IRibbonGeometry {
    const { rows, cols } = geometry;
    if (rows < 1 || cols < 1 || options.width <= 0 || options.height <= 0) {
        return geometry;
    }

    const { positions, depths, heights } = geometry;
    const focal = Math.max(1, options.focal);
    const depthRange = Math.max(1, options.depthRange);
    const zoom = options.zoom ?? 1;
    const colStep = options.colStep ?? 1;
    const rowStep = options.rowStep ?? 1;
    const scroll = options.scroll ?? 0;
    // 节拍时波形「炸高」——这是冲击作用在尺度上的那一维
    const heightGain = 1 + Math.max(0, options.pulse ?? 0) * 1.6;

    const cosYaw = Math.cos(options.yaw);
    const sinYaw = Math.sin(options.yaw);
    const cosPitch = Math.cos(options.pitch);
    const sinPitch = Math.sin(options.pitch);

    const cx = options.width / 2;
    const cy = options.height / 2;
    // 最近的一行略微探到相机前面，于是带子有「扑面」的感觉
    const zNear = -depthRange * 0.18;
    const zFar = depthRange * 0.82;

    for (let row = 0; row < rows; row++) {
        const v = rows > 1 ? row / (rows - 1) : 0;
        const z = zNear + v * (zFar - zNear);

        for (let col = 0; col < cols; col++) {
            const u = cols > 1 ? col / (cols - 1) : 0;
            const index = row * cols + col;

            // 波形内容斜着流动：列走得多、行走得少
            const position = col * colStep + row * rowStep - scroll;
            const value = readWaveform(options.waveform, position);
            // 两端收一点，避免带子边缘出现硬邦邦的竖切口
            const envelope = 0.25 + 0.75 * Math.pow(Math.sin(Math.PI * u), 0.5);
            const y = value * options.amplitude * envelope * heightGain;
            const x = (u - 0.5) * options.ribbonWidth;

            // 绕 Y 轴偏航
            const rx = x * cosYaw + z * sinYaw;
            const rz = -x * sinYaw + z * cosYaw;
            // 绕 X 轴俯仰
            const ry = y * cosPitch - rz * sinPitch;
            const rzz = y * sinPitch + rz * cosPitch;

            // 透视：分母兜底，免得顶点跑到相机背后时炸掉
            const scale = focal / Math.max(focal * 0.25, focal + rzz);
            // zoom = 冲击推近：整条带子朝观众压过来
            positions[index * 2] = cx + rx * scale * zoom;
            positions[index * 2 + 1] = cy - ry * scale * zoom;
            depths[index] = clamp((rz - zNear) / (zFar - zNear), 0, 1);
            heights[index] = y;
        }
    }

    return geometry;
}

/**
 * 一步到位：分配缓冲 + 填数据。
 *
 * 效果本体用的是「复用缓冲」的两段式接口，这个函数留给单测和一次性调用。
 */
export function computeRibbonGeometry(options: IRibbonOptions): IRibbonGeometry {
    const geometry = createRibbonGeometry(options.rows ?? 24, options.cols ?? 64);
    return updateRibbonGeometry(geometry, options);
}
