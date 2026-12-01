/**
 * 失败源的负缓存。
 *
 * 同一个源坏了就是坏了 —— 记下来，下次播不用再试一遍。
 *
 * 只记「确定坏了」的（403/404）：5xx、超时这类不确定的不能记，
 * 否则 CDN 抖一下就把一堆好源拉黑了。
 */

/** 失败记录的保留时长（毫秒），默认一天 */
export const FAILURE_TTL = 24 * 60 * 60 * 1000;

interface IFailureRecord {
    /** 什么时候确认坏的 */
    at: number;
    /** 确认坏的原因（状态码） */
    reason: string;
}

const failures = new Map<string, IFailureRecord>();

/** 记录这个源坏了 */
export function markSourceFailed(key: string, reason = "unknown") {
    if (!key) {
        return;
    }
    failures.set(key, { at: Date.now(), reason });
}

/** 这个源是不是已经确认坏了 */
export function isSourceKnownFailed(key: string): boolean {
    if (!key) {
        return false;
    }
    const record = failures.get(key);
    if (!record) {
        return false;
    }
    if (Date.now() - record.at > FAILURE_TTL) {
        // 过期了就不算了 —— 平台过几小时可能把防盗链修好
        failures.delete(key);
        return false;
    }
    return true;
}

/** 看看这个源是怎么坏的（用于提示与排查） */
export function getSourceFailure(key: string): IFailureRecord | undefined {
    return failures.get(key);
}

/** 清掉缓存（歌单里的条目被手工改过之后可以用得上） */
export function clearSourceFailures() {
    failures.clear();
}
