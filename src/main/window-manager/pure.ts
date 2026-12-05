/**
 * 窗口位置与尺寸的判定逻辑（纯逻辑，零依赖）。
 *
 * 背景：
 *   `main/window-manager` 有 769 行、**零测试覆盖**。
 *   窗口位置归一化的逻辑一旦算错，后果很直观：
 *   拔掉外接显示器后，窗口停在屏幕外，用户「找不到窗口」。
 *
 * 这类几何计算正是纯函数的最佳场景 —— 不依赖 Electron，
 * 可以把各种边界（窗口比屏幕还大、位置完全在屏幕外、负坐标）
 * 全部枚举出来测。
 */

/** 矩形区域 */
export interface IRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** 点 */
export interface IPoint {
    x: number;
    y: number;
}

/**
 * 判断一个窗口是否完全落在给定的显示区域内。
 *
 * @param windowRect 窗口区域
 * @param displayRect 显示区域
 */
export function isRectInside(
    windowRect: IRect,
    displayRect: IRect,
): boolean {
    return (
        windowRect.x >= displayRect.x &&
        windowRect.y >= displayRect.y &&
        windowRect.x + windowRect.width <= displayRect.x + displayRect.width &&
        windowRect.y + windowRect.height <= displayRect.y + displayRect.height
    );
}

/**
 * 把窗口位置归一化到显示区域内。
 *
 * 规则（与实际行为一致）：
 *   - 窗口右边超出屏幕右边界 → 往左挪，让右边贴齐屏幕右边
 *   - 窗口左边超出屏幕左边界 → 挪到屏幕左边界
 *   - 上下同理
 *
 * 窗口比屏幕还大时，往左挪会把左边也推出屏幕 ——
 * 这时以「让窗口**左上角**落在屏幕内」为准，
 * 否则窗口会完全消失在屏幕外（用户更找不到）。
 *
 * @param position 当前位置
 * @param windowSize 窗口尺寸
 * @param displayRect 显示区域
 * @returns 归一化后的位置；以及是否发生了修正
 */
export function normalizeWindowPosition(
    position: IPoint,
    windowSize: { width: number; height: number },
    displayRect: IRect,
): { position: IPoint; changed: boolean } {
    const result = { ...position };
    let changed = false;

    const displayRight = displayRect.x + displayRect.width;
    const displayBottom = displayRect.y + displayRect.height;

    const right = result.x + windowSize.width;
    const bottom = result.y + windowSize.height;

    // 右边超出 → 往左挪
    if (right > displayRight) {
        result.x = displayRight - windowSize.width;
        changed = true;
    }
    // 左边超出 → 挪回来
    if (result.x < displayRect.x) {
        result.x = displayRect.x;
        changed = true;
    }

    // 下边超出 → 往上挪
    if (bottom > displayBottom) {
        result.y = displayBottom - windowSize.height;
        changed = true;
    }
    // 上边超出 → 挪回来
    if (result.y < displayRect.y) {
        result.y = displayRect.y;
        changed = true;
    }

    // 窗口比屏幕还大：上面的调整可能把它推到屏幕另一侧之外，
    // 这时以「左上角在屏幕内」为准，否则窗口会整个消失。
    if (result.x + windowSize.width <= displayRect.x) {
        result.x = displayRect.x;
        changed = true;
    }
    if (result.y + windowSize.height <= displayRect.y) {
        result.y = displayRect.y;
        changed = true;
    }
    if (result.x >= displayRight) {
        result.x = displayRight - windowSize.width;
        changed = true;
    }
    if (result.y >= displayBottom) {
        result.y = displayBottom - windowSize.height;
        changed = true;
    }

    return { position: result, changed };
}

/**
 * 把窗口尺寸钳制到显示区域内。
 *
 * 窗口比屏幕大时缩到屏幕尺寸 —— 不缩的话用户没法拖动窗口边缘。
 *
 * @param size 当前尺寸
 * @param displayRect 显示区域
 */
export function clampWindowSize(
    size: { width: number; height: number },
    displayRect: IRect,
): { width: number; height: number } {
    return {
        width: Math.max(1, Math.min(size.width, displayRect.width)),
        height: Math.max(1, Math.min(size.height, displayRect.height)),
    };
}

/**
 * 判断两个尺寸是否「差不多一样」。
 *
 * 用于「只有尺寸真的变了才写回配置」——
 * 免得每次拖动窗口边缘都往磁盘写一次配置。
 *
 * @param a 尺寸 A
 * @param b 尺寸 B
 * @param tolerance 容差（像素）
 */
export function isSameSize(
    a: { width: number; height: number },
    b: { width: number; height: number },
    tolerance = 0,
): boolean {
    return (
        Math.abs(a.width - b.width) <= tolerance &&
        Math.abs(a.height - b.height) <= tolerance
    );
}

/**
 * 窗口位置是否有效。
 *
 * 配置里存的窗口位置可能是脏数据（NaN、Infinity），
 * 拿它去调 `setPosition` 会抛异常。
 */
export function isValidPosition(position: unknown): position is IPoint {
    if (!position || typeof position !== "object") {
        return false;
    }
    const { x, y } = position as IPoint;
    return (
        typeof x === "number" &&
        typeof y === "number" &&
        isFinite(x) &&
        isFinite(y)
    );
}
