/**
 * 给不支持取消的插件调用加硬超时。
 *
 * Promise.race 只让调用方继续往下走，不能真正终止插件底层请求；
 * 因此超时后必须换候选，不能把已经超时的同一条请求无限重试。
 */
export async function withHardTimeout<T>(
    operation: Promise<T>,
    timeoutMs: number,
): Promise<T | null> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        return null;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            operation,
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), timeoutMs);
            }),
        ]);
    } finally {
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}
