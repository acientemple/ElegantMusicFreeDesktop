/**
 * 探测一个音源到底通不通。
 *
 * 为什么不用「直接播，播不出来再说」：
 *
 * `<audio>` 元素报错要走完 DNS → TLS → HTTP → 解码 → 浏览器自己的重试策略，
 * 实测通常要 3~10 秒。而一个 `Range: bytes=0-1` 的 GET 请求，
 * 一个 RTT（约 100~300ms）就能判定这个 URL 通不通。
 *
 * 这是整个换源算法里最大的一笔时间节省。
 */

import { resolveMediaUrl } from "@renderer/utils/media-url";
import {
    canRetryProbe,
    classifyProbeFailure,
    classifyProbeStatus,
    ProbeVerdict,
    retryDelayMs,
    TRANSIENT_RETRY_LIMIT,
} from "./pure.ts";
import { withHardTimeout } from "./timeout.ts";

export interface IProbeResult {
    /** 判定 */
    verdict: ProbeVerdict;
    /** HTTP 状态码（请求根本没发出去时没有） */
    status?: number;
    /** 失败原因（用于提示与排查） */
    error?: string;
}

/**
 * 探测一个源。
 *
 * @param mediaSource 插件给的源
 * @param timeoutMs 单次探测的超时
 */
export async function probeMediaSource(
    mediaSource: IPlugin.IMediaSourceResult | null | undefined,
    timeoutMs: number,
): Promise<IProbeResult> {
    if (!mediaSource?.url) {
        return { verdict: "broken", error: "empty url" };
    }

    // 用播放器真正会用的那个地址去测
    const { url, headers } = resolveMediaUrl(
        mediaSource.url,
        mediaSource.headers,
        mediaSource.userAgent,
    );

    const deadline = Date.now() + timeoutMs;
    let lastResult: IProbeResult = { verdict: "uncertain", error: "probe timeout" };

    for (let attempt = 0; attempt <= TRANSIENT_RETRY_LIMIT; attempt++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            break;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), remaining);
        try {
            // 即使 fetch 的 abort 被底层实现忽略，外层硬超时也会放行后续候选。
            const res = await withHardTimeout(
                fetch(url, {
                    method: "GET",
                    headers: {
                        // 只取头两个字节：够判断通不通，又不会把整首歌下下来
                        Range: "bytes=0-1",
                        ...(headers ?? {}),
                    },
                    signal: controller.signal,
                }),
                remaining,
            );
            if (!res) {
                lastResult = { verdict: "uncertain", error: "probe timeout" };
            } else {
                // 服务器可能无视 Range 直接返回整个文件 —— 立刻掐掉，别把歌下完
                try {
                    res.body?.cancel?.();
                } catch {
                    // body 已经用掉了就算了
                }
                lastResult = {
                    verdict: classifyProbeStatus(res.status),
                    status: res.status,
                };
            }
        } catch (e) {
            // 网络层失败说明不了源的好坏（有可能是本机断网了）
            lastResult = {
                verdict: classifyProbeFailure(e),
                error: e instanceof Error ? e.message : String(e),
            };
        } finally {
            clearTimeout(timer);
        }

        if (!canRetryProbe(lastResult.verdict) || attempt === TRANSIENT_RETRY_LIMIT) {
            break;
        }
        const wait = retryDelayMs(attempt);
        if (deadline - Date.now() <= wait) {
            break;
        }
        await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return lastResult;
}
