/**
 * 频谱瀑布的缓冲计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 频谱瀑布是「时间轴上的频谱」：横轴是频率，纵轴是时间，
 * 每一行是某一刻的频谱剖面，新的一行不断从顶上 pushing 下来。
 * 于是画面里留着**音乐刚刚走过的痕迹** ——
 * 这是别的效果给不了的：它们只画「此刻」，看不出旋律的走向。
 */

/** 列数（横向分辨率） */
export const FALLS_COLUMNS = 128;

/** 瀑布的状态 */
export interface IFallsState {
    /** 亮度缓冲，行优先；每行 columns 个采样 */
    buffer: Float32Array;
    /** 最新一行在 buffer 中的下标（环形） */
    head: number;
    /** 行数（纵向分辨率） */
    rows: number;
    /** 列数 */
    columns: number;
}

/**
 * 建一个瀑布缓冲。
 */
export function createFallsState(
    rows: number,
    columns = FALLS_COLUMNS,
): IFallsState {
    const safeRows = Math.max(1, Math.floor(rows));
    const safeColumns = Math.max(1, Math.floor(columns));
    return {
        buffer: new Float32Array(safeRows * safeColumns),
        head: 0,
        rows: safeRows,
        columns: safeColumns,
    };
}

/**
 * 推进一帧：把「最新一行」的位置往前挪一格。
 *
 * 用环形缓冲而不是整体搬移，是为了让「最旧的一行」自然被覆盖，
 * 不需要每次都清空整块内存。
 */
export function advanceFalls(state: IFallsState): void {
    state.head = (state.head - 1 + state.rows) % state.rows;
}

/**
 * 把当前频谱写进最新的一行。
 *
 * 采样用对数偏置（u^1.6）：低频占更多列，和频谱显示的惯例一致。
 */
export function writeFallsRow(
    state: IFallsState,
    profile: Float32Array,
): void {
    const { columns, rows, buffer, head } = state;
    const count = profile?.length ?? 0;
    const offset = head * columns;
    if (count === 0) {
        for (let c = 0; c < columns; c++) {
            buffer[offset + c] = 0;
        }
        return;
    }
    for (let c = 0; c < columns; c++) {
        const u = columns > 1 ? c / (columns - 1) : 0;
        const source = Math.min(
            count - 1,
            Math.floor(Math.pow(u, 1.6) * count),
        );
        // 取邻域最大值，避免采样点正好落在谷里
        let peak = 0;
        for (let offset2 = -1; offset2 <= 1; offset2++) {
            const bin = source + offset2;
            if (bin >= 0 && bin < count && profile[bin] > peak) {
                peak = profile[bin];
            }
        }
        buffer[offset + c] = peak;
    }
}

/**
 * 读屏幕第 `screenRow` 行、第 `column` 列的亮度。
 *
 * `screenRow = 0` 是屏幕最上面 —— 也就是最新的一行。
 */
export function fallsValue(
    state: IFallsState,
    screenRow: number,
    column: number,
): number {
    const { rows, columns, buffer, head } = state;
    if (screenRow < 0 || screenRow >= rows) {
        return 0;
    }
    const row = (head + screenRow) % rows;
    return buffer[row * columns + column];
}

/**
 * 读屏幕第 `screenRow` 行的年龄：0 = 刚写下，1 = 快被覆盖。
 *
 * 老得越久，渲染时越暗 —— 音乐的痕迹会自然淡出。
 */
export function fallsAge(state: IFallsState, screenRow: number): number {
    if (state.rows <= 1) {
        return 0;
    }
    return Math.max(0, Math.min(1, screenRow / (state.rows - 1)));
}
