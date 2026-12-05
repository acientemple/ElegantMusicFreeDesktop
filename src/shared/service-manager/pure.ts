/**
 * 服务子进程管理的判定逻辑（纯逻辑，零依赖）。
 *
 * 背景：
 *   `shared/service-manager` 负责管理本地服务子进程（音源转发口）。
 *   它有一处**真实的自动重启失效**缺陷：
 *
 *   `start()` 开头是 `if (this.started) return;`，
 *   而子进程退出（exit 事件）时 `this.started` 仍然是 `true`，
 *   于是 `setTimeout` 里调的 `start()` 会**立刻返回** ——
 *   子进程永远起不来，自动重启形同虚设。
 *
 *   `stop()` 也有空指针问题：进程已经是 null 时，
 *   `this.serviceProcess.killed` 会直接抛异常。
 *
 * 这里把「退避重试的计算」与「该不该重启」抽成纯函数，
 * 便于覆盖各种边界；重试间隔的指数退避尤其需要测 ——
 * 上限写错会让子进程疯狂重启（打满 CPU）或者永远不再重试。
 */

/** 初始重试间隔（毫秒） */
export const INITIAL_RETRY_DELAY = 6000;

/** 重试间隔上限（毫秒） */
export const MAX_RETRY_DELAY = 300000;

/**
 * 计算下一次重试的等待时间（指数退避）。
 *
 * 6000 → 12000 → 24000 → … → 300000（封顶）
 *
 * @param current 当前等待时间
 * @param max 上限
 */
export function nextRetryDelay(
    current: number,
    max = MAX_RETRY_DELAY,
): number {
    const value = Number(current);
    if (!isFinite(value) || value <= 0) {
        return INITIAL_RETRY_DELAY;
    }
    // 已经是上限就不要再翻倍
    if (value >= max) {
        return max;
    }
    return Math.min(value * 2, max);
}

/**
 * 判断子进程退出后是否应该重启。
 *
 * 规则：
 *   - 主动 stop 的（`started` 为 false）→ 不重启
 *   - 正在退避等待中的 → 不重启（避免叠加重启）
 *   - 否则 → 重启
 *
 * @param started 服务是否仍处于「应当运行」的状态
 * @param pendingRestart 是否已经有一次重启在排队
 */
export function shouldRestartService(
    started: boolean,
    pendingRestart: boolean,
): boolean {
    if (!started) {
        return false;
    }
    // 已经排了一次重启，就不要再排 —— 否则会叠加出多个定时器
    return !pendingRestart;
}

/**
 * 把子进程上报的端口转成 host 地址。
 *
 * @param port 端口号
 * @param host 默认主机名
 */
export function portToHost(port: number, host = "127.0.0.1"): string | null {
    const value = Number(port);
    if (!isFinite(value) || value <= 0 || value > 65535) {
        return null;
    }
    return `http://${host}:${value}`;
}

/**
 * 判断一个服务实例当前是否可以安全地 stop。
 *
 * @param processExists 子进程对象是否存在
 * @param killed 子进程是否已被 kill
 */
export function canStopService(
    processExists: boolean,
    killed: boolean,
): boolean {
    // 进程不存在 → 无事可做，但也不能算错误
    if (!processExists) {
        return false;
    }
    // 已经被 kill 了 → 也无需再操作
    if (killed) {
        return false;
    }
    return true;
}
