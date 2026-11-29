/**
 * 音源代理。
 *
 * 桌面版里这个功能由 `res/.service/request-forwarder.js` 承担 ——
 * 一个 fork 出来的独立 Node 进程，监听 127.0.0.1:52735，
 * 渲染进程用 `?url=&method=&headers=` 拼地址。
 *
 * Web 版把它搬进服务端本体（同一个 HTTP server 的一个路由），
 * 好处是**同源**：浏览器的 <audio>/<video>/hls.js 直接引用，
 * 既不用触发 CORS 预检，也能带上插件给的请求头（MV 普遍要 Referer）。
 */

import http from "http";
import https from "https";
import net from "net";

/**
 * 域名白名单。
 *
 * 这是一个对外开放的转发口，不加限制就等于替别人做代理（SSRF）。
 * 用 MUSICFREE_PROXY_ALLOWLIST 指定逗号分隔的域名后缀（如 "music.163.com,y.qq.com"）；
 * 不设置时放行全部，但会在启动时打一条醒目的日志提醒。
 */
const allowList = (process.env.MUSICFREE_PROXY_ALLOWLIST || "")
    .split(",")
    .map((it) => it.trim().toLowerCase())
    .filter(Boolean);

/**
 * 这个地址能不能走代理。
 *
 * @param list 白名单（域名后缀）。默认读环境变量；
 *   传参是为了能单测 —— 环境变量在模块求值时就固定了，改不动。
 */
export function isProxyAllowed(url: string, list = allowList): boolean {
    if (!list.length) {
        return true;
    }
    try {
        const host = new URL(url).hostname.toLowerCase();
        return list.some((suffix) => host === suffix || host.endsWith("." + suffix));
    } catch {
        return false;
    }
}

function safeParse(data: string | null): Record<string, string> {
    if (!data) {
        return {};
    }
    try {
        return JSON.parse(data) || {};
    } catch {
        return {};
    }
}

/**
 * 浏览器带来的头不能原样转给上游：
 * 逐跳头（connection 之类）会让连接复用出问题，
 * 而 referer / origin / cookie 是浏览器的，泄露出去没意义。
 *
 * 但**插件自己给的请求头必须原样保留** —— QQ 音乐的音源要
 * `referer: https://y.qq.com/` 才不会被 CDN 拒掉。
 * 所以过滤只作用于浏览器那一层，插件的头在后面覆盖。
 */
const blockedHeaders = new Set([
    "connection",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "upgrade",
    "te",
    "trailer",
    "origin",
    "cookie",
    "referer",
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "sec-fetch-user",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
]);

function pickForwardHeaders(
    headers: Record<string, string>,
): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        if (!blockedHeaders.has(key.toLowerCase())) {
            result[key] = value;
        }
    }
    return result;
}

/**
 * 构造转发给上游的请求参数。
 *
 * 两个容易踩的坑都在这儿：
 *
 * 1. **Host 必须是目标域名**。
 *    上游 CDN 靠 Host 路由，发成本站域名会 404；
 *    更要命的是 Node 的 TLS 证书校验会拿 Host 头的值去比对证书 altnames ——
 *    用本站域名（比如 musicfree-web.onrender.com）会直接
 *    `ERR_TLS_CERT_ALTNAME_INVALID`，代理变成 500。
 * 2. **SNI 要用目标域名**，同理。
 */
export function buildForwardOptions(
    url: string,
    method: string,
    browserHeaders: Record<string, string>,
    pluginHeaders: Record<string, string> = {},
): {
        method: string;
        headers: Record<string, string>;
        servername?: string;
    } {
    const target = new URL(url);
    return {
        method,
        headers: {
            // 浏览器那一层：去掉逐跳头和本地信息
            ...pickForwardHeaders(browserHeaders),
            // 插件那一层：原样保留（referer 之类全靠它）
            ...pluginHeaders,
            // Host / SNI 一律用目标域名，放在最后覆盖
            host: target.host,
        },
        // IP 形式的地址不能设 SNI
        ...(net.isIP(target.hostname) ? {} : { servername: target.hostname }),
    };
}

/**
 * 把请求转发到目标地址，响应原样回给客户端。
 *
 * @param browserHeaders 浏览器发过来的头（会被过滤掉逐跳头与本地信息）
 * @param pluginHeaders  插件给的请求头（原样保留，QQ 音乐的 referer 靠它）
 */
export function forwardRequest(
    clientRes: http.ServerResponse,
    url: string,
    method: string,
    browserHeaders: Record<string, string>,
    pluginHeaders: Record<string, string> = {},
) {
    const options = buildForwardOptions(url, method, browserHeaders, pluginHeaders);

    const protocol = url.startsWith("https") ? https : http;
    const req = protocol.request(url, options, (targetRes) => {
        clientRes.writeHead(targetRes.statusCode, targetRes.headers);
        targetRes.pipe(clientRes, { end: true });

        // 上游中途断开时 pipe 不会把错误传给客户端响应，
        // 客户端会一直挂着等一个永远不来的结尾。
        targetRes.on("error", (error) => {
            console.error("Error forwarding response:", error);
            clientRes.destroy();
        });

        clientRes.on("close", () => {
            targetRes.destroy();
        });
    });

    req.on("error", (error) => {
        console.error("Error forwarding request:", error);
        clientRes.writeHead(500, { "Content-Type": "text/plain" });
        clientRes.end("Internal Server Error");
    });

    req.end();
}

export function handleProxyRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    // 请求路径是 /api/proxy?url=...&method=...&headers=...
    const query = new URL(req.url || "/", "http://localhost").searchParams;
    const url = query.get("url");
    const method = query.get("method") || "GET";
    const headers = safeParse(query.get("headers"));

    if (!url) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad Request: Missing URL");
        return;
    }

    if (!isProxyAllowed(url)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden: host not allowed");
        return;
    }

    // 只转发 GET：媒体流是 GET；POST 之类交给插件自己发（服务端直连，没有跨域问题）
    if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "text/plain" });
        res.end("Only GET requests are allowed");
        return;
    }

    forwardRequest(
        res,
        url,
        method,
        // 浏览器的头：过滤掉逐跳头与本地信息（referer/origin/cookie）
        req.headers as Record<string, string>,
        // 插件自己给的头：原样保留 —— QQ 音乐的音源要 referer 才不会被 CDN 拒
        headers as Record<string, string>,
    );
}
