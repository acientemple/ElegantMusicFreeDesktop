/**
 * 流体涡旋场的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * ── 这个模块为什么是「速度场 + 密度场」两件事 ──
 *
 * 早先这个效果在网格里**随机**撒能量，形状完全由自身的平流方程演化 ——
 * 音乐只决定「倒多少进去」，倒到哪儿全看运气，
 * 于是换首曲子涡旋照样长在老地方，看上去像在按自己的节奏转。
 *
 * 后来改成「按频段往固定竖带里注入」，位置确实跟着频谱走了，
 * 但画面还是一坨：原因是没有**速度场**。
 * 密度场自己不会流动 —— 只有注入点，没有把能量搬走的机制，
 * 注入多少就堆多少，最后要么几个孤零零的亮点，要么整屏糊成一片纯色
 * （后者是更糟的：局部梯度陡到把采样的回溯坐标甩出网格，
 *  采样越界取到 undefined，整场变成 NaN，颜色函数拿到非法值，
 *  画布于是保留上一次的填充色 —— 整屏一块死色）。
 *
 * 现在的结构是经典的两步法：
 *
 * 1. **速度场（velocity）**：由频谱直接生成 —— 每个频段在空间里对应一个
 *    涡旋源，涡旋源的强度就是该频段的能量，涡旋中心的高度由段内峰值位置决定。
 *    速度场是**无散**的（旋涡不会凭空产生或消失），由 Biot–Savart 型公式算出。
 * 2. **密度场（density）**：被速度场搬运的标量。密度由频谱在对应位置注入，
 *    然后每帧沿速度场做半拉格朗日平流。
 *
 * 于是：低音重 → 左侧涡旋大、右侧安静；旋律走到高音 → 涡旋搬家到右侧。
 * 涡旋的**位置、强度、大小**三者全部由音乐决定，不是自己转圈。
 */

/** 密度场的上限（防止局部梯度陡到把采样坐标甩出网格） */
export const FIELD_MAX_VALUE = 3;

/** 一次注入计划 */
export interface IInjection {
    /** 网格列（0..gridWidth-1） */
    column: number;
    /** 网格行（0..gridHeight-1） */
    row: number;
    /** 注入能量 */
    amount: number;
    /**
     * 该频段里峰值在段内的相对位置 0..1。
     *
     * 用来在同一频段内部做纵向错开 —— 段里的哪个位置最响，
     * 注入点就落在那个高度上，于是「音色的厚薄」也进得了画面。
     */
    peakWithin: number;
}

/** 一个涡旋源 */
export interface IVortex {
    /** 涡旋中心列 */
    column: number;
    /** 涡旋中心行 */
    row: number;
    /** 涡旋强度（正数逆时针，负数顺时针） */
    strength: number;
}

/** 速度场：每个格子一个速度矢量 */
export interface IVelocityField {
    /** 水平分量（格/帧） */
    u: Float32Array;
    /** 垂直分量（格/帧） */
    v: Float32Array;
}

/**
 * 按频谱规划本帧的注入点。
 *
 * 每个频段给出**一列竖带**上的若干注入点，而不是一个点：
 * 密度只灌在几个孤立格子里时，密度场几乎没有连续结构，
 * 画面上只会有几个孤零零的亮点，涡旋无从形成。
 * 竖带铺开之后，密度才有连续的条带可卷。
 *
 * @param profile    频谱剖面（0..1）
 * @param gridWidth  网格列数
 * @param gridHeight 网格行数
 * @param totalEnergy 频段数（频谱被切成几段）
 */
export function planInjection(
    profile: Float32Array,
    gridWidth: number,
    gridHeight: number,
    totalEnergy: number,
): IInjection[] {
    const injections: IInjection[] = [];
    const count = profile?.length ?? 0;
    if (count === 0 || gridWidth <= 0 || gridHeight <= 0) {
        return injections;
    }
    const bands = Math.max(1, Math.min(count, totalEnergy));
    for (let band = 0; band < bands; band++) {
        // 这一段频谱的峰值，以及它在段内的位置
        const from = Math.floor((band / bands) * count);
        const to = Math.max(from + 1, Math.floor(((band + 1) / bands) * count));
        let energy = 0;
        let peakIndex = from;
        for (let i = from; i < to && i < count; i++) {
            if (profile[i] > energy) {
                energy = profile[i];
                peakIndex = i;
            }
        }
        if (energy <= 0.02) {
            continue;
        }
        // 频段 → 网格列：低频在左，高频在右
        const column = Math.min(
            gridWidth - 1,
            Math.floor(((band + 0.5) / bands) * gridWidth),
        );
        // 段内峰值位置 0..1
        const peakWithin =
            to > from
                ? Math.min(1, Math.max(0, (peakIndex - from) / (to - from)))
                : 0;
        // 注入带的中线：由「频段序号 + 段内峰值位置」决定，
        // 于是同一段频谱里更响的那个位置会打在更高（更低）的地方。
        const centerRow = Math.min(
            gridHeight - 1,
            Math.floor(
                (0.25 + ((band + peakWithin) / bands) * 0.5) * gridHeight,
            ),
        );
        // 竖带：中心亮、两侧按余弦衰减
        const halfHeight = Math.max(1, Math.round(gridHeight / 8));
        for (let offset = -halfHeight; offset <= halfHeight; offset++) {
            const row = centerRow + offset;
            if (row < 0 || row >= gridHeight) {
                continue;
            }
            const falloff = Math.cos((offset / (halfHeight + 1)) * (Math.PI / 2));
            if (falloff <= 0.02) {
                continue;
            }
            injections.push({
                column,
                row,
                amount: energy * falloff,
                peakWithin,
            });
        }
    }
    return injections;
}

/**
 * 由频谱规划涡旋源。
 *
 * 每个频段贡献一个涡旋：
 * - **横向位置** = 该频段对应的列（低频在左，高频在右）
 * - **纵向位置** = 段内峰值所在的高度
 * - **强度** = 该频段的能量
 * - **旋向** = 频段序号决定（相邻频段反向），避免所有涡旋同向叠成一片
 */
export function planVortices(
    profile: Float32Array,
    gridWidth: number,
    gridHeight: number,
    totalEnergy: number,
): IVortex[] {
    const vortices: IVortex[] = [];
    const count = profile?.length ?? 0;
    if (count === 0 || gridWidth <= 0 || gridHeight <= 0) {
        return vortices;
    }
    const bands = Math.max(1, Math.min(count, totalEnergy));
    for (let band = 0; band < bands; band++) {
        const from = Math.floor((band / bands) * count);
        const to = Math.max(from + 1, Math.floor(((band + 1) / bands) * count));
        let energy = 0;
        let peakIndex = from;
        for (let i = from; i < to && i < count; i++) {
            if (profile[i] > energy) {
                energy = profile[i];
                peakIndex = i;
            }
        }
        if (energy <= 0.02) {
            continue;
        }
        const column = Math.min(
            gridWidth - 1,
            Math.floor(((band + 0.5) / bands) * gridWidth),
        );
        const peakWithin =
            to > from
                ? Math.min(1, Math.max(0, (peakIndex - from) / (to - from)))
                : 0;
        const row = Math.min(
            gridHeight - 1,
            Math.floor(
                (0.25 + ((band + peakWithin) / bands) * 0.5) * gridHeight,
            ),
        );
        // 旋向交替：奇偶频段反向，涡旋之间才会互相绕而不是撞在一起
        const direction = band % 2 === 0 ? 1 : -1;
        vortices.push({
            column,
            row,
            strength: energy * direction,
        });
    }
    return vortices;
}

/**
 * 由涡旋源算出速度场（Biot–Savart 型）。
 *
 * 单个点涡在位置 p 处对点 q 产生的速度：
 *   v = strength *  perp(q - p) / |q - p|^2
 * 其中 perp 是把向量旋转 90°。这个形式保证速度场**无散** ——
 * 涡旋只会搬运密度，不会凭空在某些地方堆出密度来。
 *
 * 距离用软化半径（`SOFTENING`）避免除以零。
 */
export const SOFTENING = 2.5;

/**
 * 计算速度场。
 *
 * @param vortices   涡旋源
 * @param gridWidth  网格列数
 * @param gridHeight 网格行数
 * @param out        复用的输出结构
 */
export function buildVelocityField(
    vortices: IVortex[],
    gridWidth: number,
    gridHeight: number,
    out?: IVelocityField,
): IVelocityField {
    const u = out?.u ?? new Float32Array(gridWidth * gridHeight);
    const v = out?.v ?? new Float32Array(gridWidth * gridHeight);
    u.fill(0);
    v.fill(0);

    for (const vortex of vortices ?? []) {
        if (!Number.isFinite(vortex.strength) || vortex.strength === 0) {
            continue;
        }
        const strength = Math.min(1.5, Math.abs(vortex.strength));
        const sign = vortex.strength >= 0 ? 1 : -1;
        for (let y = 0; y < gridHeight; y++) {
            for (let x = 0; x < gridWidth; x++) {
                const dx = x - vortex.column;
                const dy = y - vortex.row;
                const r2 = dx * dx + dy * dy + SOFTENING * SOFTENING;
                const factor = (sign * strength) / r2;
                const index = y * gridWidth + x;
                u[index] += -dy * factor;
                v[index] += dx * factor;
            }
        }
    }

    // 限速：单帧位移超过一格会让半拉格朗日采样漏掉太多细节，
    // 涡旋看起来会变成一格一格的跳变。
    const MAX_SPEED = 0.8;
    for (let i = 0; i < u.length; i++) {
        const speed = Math.hypot(u[i], v[i]);
        if (speed > MAX_SPEED) {
            const scale = MAX_SPEED / speed;
            u[i] *= scale;
            v[i] *= scale;
        }
    }

    return { u, v };
}

/** 双线性采样（环形边界） */
export function sampleField(
    field: Float32Array,
    x: number,
    y: number,
    gridWidth: number,
    gridHeight: number,
): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    // 四个角都要归一化到 [0, size)。
    //
    // 只归一化 x0/y0 不够：平流的回溯坐标可能落到网格之外，
    // 此时 x0 可能是负数，而 (x0 + 1) % gridWidth 在 x0 为负时
    // **仍然是负数**（JS 的 % 保留符号）—— 索引越界取到 undefined，
    // 参与运算后整场变成 NaN，画面于是退化成一片纯色。
    const cx0 = ((x0 % gridWidth) + gridWidth) % gridWidth;
    const cy0 = ((y0 % gridHeight) + gridHeight) % gridHeight;
    const x1 = (cx0 + 1) % gridWidth;
    const y1 = (cy0 + 1) % gridHeight;

    const v00 = field[cy0 * gridWidth + cx0];
    const v10 = field[cy0 * gridWidth + x1];
    const v01 = field[y1 * gridWidth + cx0];
    const v11 = field[y1 * gridWidth + x1];

    return (
        v00 * (1 - fx) * (1 - fy) +
        v10 * fx * (1 - fy) +
        v01 * (1 - fx) * fy +
        v11 * fx * fy
    );
}

/** 某点的旋度（用于判断场的旋转方向） */
export function curlAt(
    field: Float32Array,
    x: number,
    y: number,
    gridWidth: number,
    gridHeight: number,
): number {
    const left = field[y * gridWidth + ((x - 1 + gridWidth) % gridWidth)];
    const right = field[y * gridWidth + ((x + 1) % gridWidth)];
    const up = field[((y - 1 + gridHeight) % gridHeight) * gridWidth + x];
    const down = field[((y + 1) % gridHeight) * gridWidth + x];
    return right - left - (down - up);
}

/**
 * 推进一帧：密度场沿速度场做半拉格朗日平流，并按 `dissipation` 耗散。
 *
 * 每格的值会被钳在 `FIELD_MAX_VALUE` 以内 —— 场没有源项，
 * 注入又固定在少数几格上，不钳住的话局部梯度会一路飙升，
 * 把回溯坐标甩出网格（那一步曾经直接把整场打成 NaN）。
 */
export function advectField(
    field: Float32Array,
    next: Float32Array,
    velocity: IVelocityField,
    gridWidth: number,
    gridHeight: number,
    dissipation = 0.96,
): void {
    const { u, v } = velocity;
    for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
            const index = y * gridWidth + x;
            // 沿速度反向回溯一格，取那里的密度
            const sourceX = x - u[index];
            const sourceY = y - v[index];
            const value = sampleField(
                field,
                sourceX,
                sourceY,
                gridWidth,
                gridHeight,
            ) * dissipation;
            next[index] =
                Number.isFinite(value) ? Math.min(FIELD_MAX_VALUE, value) : 0;
        }
    }
    field.set(next);
}
