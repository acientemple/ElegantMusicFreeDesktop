import type * as http from "node:http";

/**
 * 音源代理的纯逻辑：超时参数、错误分类、响应头过滤。
 *
 * 与网络无关的部分全在这儿，方便单测 —— node:test 能直接加载，
 * 不用起 HTTP 服务。
 *
 * ## 为什么需要超时
 *
 * 桌面版的转发器（`res/.service/request-forwarder.js`）也没有超时，
 * 但它跑在**本机 127.0.0.1:52735**：上游半开时最多把本机那个请求挂住。
 *
 * Web 版把转发搬进了**公网可访问的容器**里，性质完全变了：
 * 一个挂起的请求会占住连接与文件描述符，攒够之后新连接建立不起来，
 * 网关就会拿到连接失败 —— 表现为 502。
 *
 * 所以这里给两段超时：
 * - **建连超时**：DNS + TCP + TLS 全程的上限
 * - **首字节超时**：连上了但对方迟迟不吭声（半开连接）
 */

/** 代理转发的默认超时（毫秒） */
export const PROXY_TIMEOUT_MS = 15000;

/** 首字节超时（毫秒）：连上之后多久拿不到响应头就放弃 */
export const PROXY_FIRST_BYTE_TIMEOUT_MS = 10000;

/**
 * 转发响应时必须剥掉的 header。
 *
 * `set-cookie` 尤其重要：实测发现上游（如 kuwo.cn）会把第三方统计 cookie
 * （`Hm_Iuvt_...`）透传到我们的域名下。它：
 * - 对播放毫无功能价值
 * - 让响应头变大（每个音频分段都带一遍）
 * - 在浏览器里写入一个属于别人域名的 cookie，属于不必要的隐私暴露
 *
 * 逐跳头（hop-by-hop）也不该透传 —— 它们只对当前连接有效，
 * 转发给客户端后语义错误，Node 也可能据此做出错误行为。
 */
export const STRIP_RESPONSE_HEADERS = [
    "set-cookie",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
] as const;

/**
 * 过滤上游响应头，去掉逐跳头与 set-cookie。
 *
 * 保留 content-length / content-range / cache-control / accept-ranges
 * 等流式播放必需的头。
 */
export function filterProxyResponseHeaders(
    headers: http.IncomingHttpHeaders,
): http.OutgoingHttpHeaders {
    const result: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(headers)) {
        if (value === undefined) {
            continue;
        }
        if (STRIP_RESPONSE_HEADERS.includes(key.toLowerCase() as any)) {
            continue;
        }
        result[key] = value;
    }
    return result;
}

/**
 * 代理失败的两种语义。
 *
 * - `bad-gateway`：上游没接住（连接被拒、DNS 解析失败、TLS 失败）——
 *   上游本身有问题，换一条源可能就好了；
 * - `gateway-timeout`：上游接住了但没在时间内给数据 —— 上游半开或极慢。
 *
 * 区分它们的实际价值：**日志里能一眼看出 502 是本服务返回的还是网关返回的**。
 * 网关 502 = 实例本身不可达；应用 502 = 上游音源不可达。两者根因完全不同。
 */
export type ProxyFailureKind = "bad-gateway" | "gateway-timeout";

/** 错误 → HTTP 状态码 */
export const PROXY_FAILURE_STATUS: Record<ProxyFailureKind, number> = {
    "bad-gateway": 502,
    "gateway-timeout": 504,
};

/** 错误 → 面向客户端的简短说明 */
export const PROXY_FAILURE_MESSAGE: Record<ProxyFailureKind, string> = {
    "bad-gateway": "Bad Gateway",
    "gateway-timeout": "Gateway Timeout",
};

/**
 * 判断一个转发错误属于哪一类。
 *
 * @param error Node 的请求错误
 * @param timedOut 是不是我们自己触发的超时（req.destroy(new Error(...))）
 */
export function classifyProxyFailure(
    error: unknown,
    timedOut = false,
): ProxyFailureKind {
    if (timedOut) {
        return "gateway-timeout";
    }
    const code = (error as any)?.code;
    const message = String((error as any)?.message ?? error ?? "");

    // 超时类：socket 挂起后被销毁
    if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
        return "gateway-timeout";
    }
    if (/timeout|timed out|ETIMEDOUT/i.test(message)) {
        return "gateway-timeout";
    }

    // 其余都是上游没接住
    return "bad-gateway";
}

/**
 * 算这次转发该给多少超时。
 *
 * 不能超过外部传入的上限 —— 网关有自己的超时，
 * 我们必须比它先收手，否则网关先断开，用户看到的就是网关 502 而不是我们的 504。
 *
 * @param limit 外部给的上限（毫秒）
 */
export function resolveProxyTimeout(limit: number = PROXY_TIMEOUT_MS): number {
    if (!Number.isFinite(limit) || limit <= 0) {
        return PROXY_TIMEOUT_MS;
    }
    return Math.min(limit, PROXY_TIMEOUT_MS);
}
