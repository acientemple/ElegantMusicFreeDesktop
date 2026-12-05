/**
 * 睡眠定时的判定逻辑。
 *
 * 零依赖：不 import 别名、不碰 window/document/Electron/React，
 * 以便 node:test 直接加载（见 docs/architecture/feature-guardrails.md）。
 *
 * RepeatMode 用其字符串值表达，避免 import @/common/constant：
 * Queue = "queue-repeat"、Shuffle = "shuffle"、Loop = "loop"。
 */

export type SleepTimerMode = "off" | "duration" | "endOfQueue";

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 600;
export const DEFAULT_MINUTES = 30;

/** 时长钳制：过滤 NaN / Infinity / 越界值 */
export function clampMinutes(raw: unknown): number {
    // null / undefined / 空串视作「未填写」，回退默认值；
    // 不能走 Number()（Number(null) = 0 会被钳成最小值 1）。
    if (raw === null || raw === undefined || raw === "") {
        return DEFAULT_MINUTES;
    }
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) {
        return DEFAULT_MINUTES;
    }
    return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(n)));
}

/**
 * 是否播完当前这一轮。
 *
 * - Loop（单曲循环）：恒 false —— 单曲循环没有「一轮结束」的概念
 * - 队列为空 / 索引非法：false
 * - 最后一首：true
 */
export function isQueueFinished(
    index: number,
    queueLength: number,
    repeatMode: string,
): boolean {
    if (repeatMode === "loop") {
        return false;
    }
    if (!Number.isFinite(index) || !Number.isFinite(queueLength)) {
        return false;
    }
    if (queueLength <= 0 || index < 0) {
        return false;
    }
    return index === queueLength - 1;
}

/** 到点判定：now >= endAt。endAt 非法（NaN/Infinity）时恒 false */
export function isExpired(endAt: number, now: number): boolean {
    if (!Number.isFinite(endAt) || !Number.isFinite(now)) {
        return false;
    }
    return now >= endAt;
}

/** 剩余秒数，向上取整（保证倒计时最后一秒显示 1 而非 0），最小 0 */
export function remainingSeconds(endAt: number, now: number): number {
    if (!Number.isFinite(endAt)) {
        return 0;
    }
    return Math.max(0, Math.ceil((endAt - now) / 1000));
}

/** 剩余秒数格式化：小于 1 小时用 mm:ss，否则 h:mm:ss */
export function formatRemaining(seconds: number): string {
    const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(secs)}`
        : `${pad(minutes)}:${pad(secs)}`;
}
