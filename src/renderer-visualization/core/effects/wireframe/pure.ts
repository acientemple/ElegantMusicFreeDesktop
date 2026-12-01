/**
 * 变形线框（wireframe）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— 这样 `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../wireframe.ts`，它只负责「调这里的数学 + 画线」。
 */

/** 网格分辨率（顶点数） */
export interface IGridSize {
    /** 纵深方向的行数（每行一个深度层） */
    rows: number;
    /** 横向的列数（每列对应一个频谱采样位置） */
    cols: number;
}

/** 一帧的线框几何 */
export interface IWireframeGeometry {
    /** 投影后的屏幕坐标：[x0, y0, x1, y1, ...]，长度 = 顶点数 × 2 */
    positions: Float32Array;
    /** 每个顶点的深度系数：0 = 最近，1 = 最远 */
    depths: Float32Array;
    /** 边索引：[v0, v1, v0, v1, ...]，每对是一条线段 */
    edges: Int32Array;
    /** 顶点数 */
    vertexCount: number;
}

/** 计算几何的入参 */
export interface IWireframeGeometryOptions {
    rows: number;
    cols: number;
    /** 每列的能量 0..1，长度应为 cols */
    profile: Float32Array;
    /** 画布宽（CSS 像素） */
    width: number;
    /** 画布高（CSS 像素） */
    height: number;
    /** 相机绕 Y 轴的角度（弧度） */
    rotation: number;
    /** 相机俯仰角（弧度） */
    pitch: number;
    /** 高度整体缩放系数 */
    amplitude: number;
    /** 时间（秒），驱动横向流动的波 */
    time: number;
    /** 节拍脉冲 0..1 */
    beat: number;
}

/** 网格的世界宽度 = 画布宽的多少倍 */
const GRID_WIDTH_RATIO = 1.25;
/** 网格的世界深度 = 画布高的多少倍 */
const GRID_DEPTH_RATIO = 2.2;
/** 焦距 = 网格深度的多少倍（越大越平，越小透视越强） */
const FOCAL_RATIO = 1.6;
/** 地平线在画布高度的位置（0.66 = 偏上，远处收拢在上方） */
const HORIZON_RATIO = 0.66;
/** 低频在横向上占的比重（>1 表示低频更宽） */
const SPECTRUM_BIAS = 1.6;

function clamp(value: number, min: number, max: number): number {
    if (value < min) {
        return min;
    }
    if (value > max) {
        return max;
    }
    return value;
}

/**
 * 按画布尺寸决定网格分辨率。
 *
 * 上限是硬约束：顶点 ≤ 640、边 ≤ 1280。
 * 网页版是页内浮层，手机竖屏时画布又高又窄，不设上限会直接拖垮帧率。
 */
export function resolveGridSize(width: number, height: number): IGridSize {
    const cols = clamp(Math.round(width / 12), 12, 48);
    const rows = clamp(Math.round(height / 10), 10, 30);
    return { rows, cols };
}

/**
 * 把频谱采样成「每列一个能量值」。
 *
 * - `frequency` 是 256 个**对数分布**的 bin（低频稀、高频密），
 *   所以横向位置用 `u^1.6` 偏置，让低频占更多宽度。
 * - 每个位置取左右各一个 bin 的最大值，避免采样点正好落在谷里。
 */
export function sampleSpectrumProfile(
    frequency: Uint8Array,
    cols: number,
    out?: Float32Array,
): Float32Array {
    const profile = out ?? new Float32Array(Math.max(0, cols));
    if (cols <= 0 || !frequency || frequency.length === 0) {
        return profile;
    }

    const binCount = frequency.length;
    for (let col = 0; col < cols; col++) {
        const u = cols > 1 ? col / (cols - 1) : 0;
        const center = Math.min(
            binCount - 1,
            Math.floor(Math.pow(u, SPECTRUM_BIAS) * binCount),
        );

        let peak = 0;
        for (let offset = -1; offset <= 1; offset++) {
            const bin = center + offset;
            if (bin >= 0 && bin < binCount) {
                const value = frequency[bin];
                if (value > peak) {
                    peak = value;
                }
            }
        }
        profile[col] = peak / 255;
    }
    return profile;
}

/**
 * 构建网格的边索引。
 *
 * 横向边：同一行内相邻两列；纵向边：同一列内相邻两行。
 */
export function buildGridEdges(rows: number, cols: number): Int32Array {
    if (rows < 2 || cols < 2) {
        return new Int32Array(0);
    }

    const horizontal = rows * (cols - 1);
    const vertical = cols * (rows - 1);
    const edges = new Int32Array((horizontal + vertical) * 2);

    let cursor = 0;
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols - 1; col++) {
            edges[cursor++] = row * cols + col;
            edges[cursor++] = row * cols + col + 1;
        }
    }
    for (let row = 0; row < rows - 1; row++) {
        for (let col = 0; col < cols; col++) {
            edges[cursor++] = row * cols + col;
            edges[cursor++] = (row + 1) * cols + col;
        }
    }
    return edges;
}

/**
 * 分配一份几何缓冲。
 *
 * 每帧重新 new Float32Array 会在 60fps 下制造可观的 GC 压力，
 * 所以缓冲由调用方持有、尺寸不变时复用。
 */
export function createWireframeGeometry(
    rows: number,
    cols: number,
): IWireframeGeometry {
    const vertexCount = Math.max(0, rows * cols);
    return {
        positions: new Float32Array(vertexCount * 2),
        depths: new Float32Array(vertexCount),
        edges: buildGridEdges(rows, cols),
        vertexCount,
    };
}

/**
 * 把顶点算出来并写进几何缓冲（原地覆盖）。
 *
 * 顶点高度 = 频谱脊线 + 流动波，两端低中间高形成山脉；
 * 纵深方向近大远小，再经绕 Y 轴旋转与俯仰，最后做透视投影。
 */
export function updateWireframeGeometry(
    geometry: IWireframeGeometry,
    options: IWireframeGeometryOptions,
): IWireframeGeometry {
    const {
        rows,
        cols,
        profile,
        width,
        height,
        rotation,
        pitch,
        amplitude,
        time,
        beat,
    } = options;

    if (rows < 2 || cols < 2 || width <= 0 || height <= 0) {
        return geometry;
    }

    const { positions, depths } = geometry;
    const gridWidth = width * GRID_WIDTH_RATIO;
    const gridDepth = Math.max(height * GRID_DEPTH_RATIO, 120);
    const focal = gridDepth * FOCAL_RATIO;
    const cx = width / 2;
    const cy = height * HORIZON_RATIO;

    const cosR = Math.cos(rotation);
    const sinR = Math.sin(rotation);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const beatGain = 1 + beat * 0.5;

    for (let row = 0; row < rows; row++) {
        const v = row / (rows - 1);
        const z = (v - 0.5) * gridDepth;
        // 近处起伏更大，远处趋于平坦
        const depthScale = 0.55 + 0.45 * (1 - v);

        for (let col = 0; col < cols; col++) {
            const u = col / (cols - 1);
            const index = row * cols + col;

            const energy =
                profile.length > 0
                    ? profile[Math.min(profile.length - 1, col)]
                    : 0;
            const ridge = Math.pow(energy, 1.35);
            const wave =
                0.5 + 0.5 * Math.sin(u * 7.5 - time * 1.7 + v * 3.4);
            // 两端低中间高 → 山脉感
            const envelope =
                0.35 + 0.65 * Math.pow(Math.sin(Math.PI * u), 0.6);
            const y =
                amplitude *
                (ridge * 1.3 + wave * 0.22) *
                envelope *
                depthScale *
                beatGain;

            const x = (u - 0.5) * gridWidth;

            // 绕 Y 轴旋转（只摆动，不转到背面）
            const xr = x * cosR - z * sinR;
            const zr = x * sinR + z * cosR;
            // 俯仰：远处抬到画面上方，近处落到画面下方
            const yr = y * cosP + zr * sinP;
            // 透视：zr 为负（靠近相机）→ 放大
            const scale = focal / (focal + zr);

            positions[index * 2] = cx + xr * scale;
            positions[index * 2 + 1] = cy - yr * scale;

            const depth = (zr + gridDepth / 2) / gridDepth;
            depths[index] = clamp(depth, 0, 1);
        }
    }

    return geometry;
}

/**
 * 一步到位：分配缓冲 + 填数据。
 *
 * 效果本体用的是「复用缓冲」的两段式接口，这个函数留给单测和一次性调用。
 */
export function computeWireframeGeometry(
    options: IWireframeGeometryOptions,
): IWireframeGeometry {
    const geometry = createWireframeGeometry(options.rows, options.cols);
    return updateWireframeGeometry(geometry, options);
}
