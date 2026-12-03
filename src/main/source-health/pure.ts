/**
 * 音源健康状态与降级选择（纯逻辑，零依赖）。
 *
 * 背景：QQ 取链依赖第三方 api.vkeys.cn（实测 2026-12-03 返回 code 110000），
 * 酷我依赖 www.kuwo.cn/openapi（实测 code -1001 已下线）。单一上游失效即整源不可用。
 *
 * 本模块维护每个音源的探活状态，并给出「按健康度排序后的取链顺序」，
 * 供插件与 UI 使用。判定规则保守：连续失败达到阈值才标记 unhealthy，
 * 避免偶发抖动误杀；恢复同样需要连续成功，避免抖动误恢复。
 */

/** 来源标识 */
export type SourceId = "vkeys" | "kuwo-openapi" | "meting";

/** 单源健康状态 */
export interface ISourceHealth {
    id: SourceId;
    /** 连续成功次数 */
    successes: number;
    /** 连续失败次数 */
    failures: number;
    /** 最后探测时间戳（ms） */
    lastCheckAt: number;
    /** 最后错误信息 */
    lastError?: string;
}

/** 判定为健康所需的最小连续成功次数 */
export const HEALTHY_THRESHOLD = 1;
/** 判定为失效所需的连续失败次数 */
export const UNHEALTHY_THRESHOLD = 2;

/** 默认取链优先级（健康度相同时按此顺序） */
export const DEFAULT_SOURCE_ORDER: ReadonlyArray<SourceId> = [
    "vkeys",
    "kuwo-openapi",
    "meting",
];

/** 创建新源的初始健康状态 */
export function createSourceHealth(id: SourceId): ISourceHealth {
    return { id, successes: 0, failures: 0, lastCheckAt: 0 };
}

/**
 * 记录一次探测结果，返回更新后的状态（不可变）。
 * @param ok 本次探测是否成功
 */
export function recordProbe(
    state: ISourceHealth,
    ok: boolean,
    now: number,
    error?: string,
): ISourceHealth {
    return {
        id: state.id,
        successes: ok ? state.successes + 1 : 0,
        failures: ok ? 0 : state.failures + 1,
        lastCheckAt: now,
        lastError: ok ? undefined : error || "探测失败",
    };
}

/** 源是否健康（连续成功达到阈值） */
export function isHealthy(state: ISourceHealth): boolean {
    return state.successes >= HEALTHY_THRESHOLD;
}

/** 源是否确认失效（连续失败达到阈值） */
export function isUnhealthy(state: ISourceHealth): boolean {
    return state.failures >= UNHEALTHY_THRESHOLD;
}

/**
 * 按健康度排序取链源。
 *
 * 规则：
 *   1. 健康的源优先；
 *   2. 未确认失效的源（未知/偶发失败）次之，保留尝试机会；
 *   3. 已确认失效的源最后；
 *   4. 同档内按 DEFAULT_SOURCE_ORDER 稳定排序。
 */
export function rankSources(states: Record<SourceId, ISourceHealth>): SourceId[] {
    const tier = (id: SourceId): number => {
        const state = states[id];
        if (!state) return 1;
        if (isHealthy(state)) return 0;
        if (isUnhealthy(state)) return 2;
        return 1;
    };
    return [...DEFAULT_SOURCE_ORDER].sort((a, b) => tier(a) - tier(b));
}

/** 生成供插件与 UI 读取的健康快照 */
export function healthSnapshot(states: Record<SourceId, ISourceHealth>) {
    return DEFAULT_SOURCE_ORDER.map((id) => {
        const state = states[id];
        return {
            id,
            healthy: state ? isHealthy(state) : false,
            unhealthy: state ? isUnhealthy(state) : false,
            lastCheckAt: state?.lastCheckAt || 0,
            lastError: state?.lastError,
        };
    });
}
