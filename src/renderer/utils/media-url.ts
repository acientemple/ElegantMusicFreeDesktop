/**
 * 把插件给的音源地址，改写成「播放器实际会用的那个地址」。
 *
 * 单独成文件是为了让探测（source-fallback）和播放器用**完全同一套**改写逻辑 ——
 * 探测的结论只有在地址一致时才有意义：
 * 带 header 的源要经过转发服务（桌面版）/ 代理（网页版），
 * 测的是原始 CDN 直连的话，测通了不代表实际能播。
 */

import { encodeUrlHeaders } from "@/common/normalize-util";
import ServiceManager from "@shared/service-manager/renderer";

export interface IResolvedMediaUrl {
    /** 实际要请求的地址 */
    url: string;
    /**
     * 还要自己带上的请求头。
     *
     * 大多数情况是 null —— 请求头已经被拼进转发地址里了。
     * 只有「带 Authorization 且没有转发服务」时才会留着头。
     */
    headers: Record<string, any> | null;
}

/**
 * 改写音源地址。
 *
 * @param url 插件给的原始地址
 * @param sourceHeaders 插件给的请求头
 * @param userAgent 插件给的 UA（会被并进请求头）
 */
export function resolveMediaUrl(
    url: string,
    sourceHeaders?: Record<string, any> | null,
    userAgent?: string | null,
): IResolvedMediaUrl {
    let result = url;
    let headers: Record<string, any> | null = null;

    const urlObj = new URL(url);

    // 1. UA 并进请求头
    if (sourceHeaders || userAgent) {
        headers = { ...(sourceHeaders ?? {}) };
        if (userAgent) {
            headers["user-agent"] = userAgent;
        }
    }

    // 2. 地址里带着账号密码的，转成 Basic 认证头
    if (urlObj.username && urlObj.password) {
        const authHeader = `Basic ${btoa(
            `${decodeURIComponent(urlObj.username)}:${decodeURIComponent(
                urlObj.password,
            )}`,
        )}`;
        urlObj.username = "";
        urlObj.password = "";
        headers = {
            ...(headers || {}),
            Authorization: authHeader,
        };
        result = urlObj.toString();
    }

    // 3. 带请求头的源要走转发服务（桌面版是本地转发进程，网页版是服务端代理），
    //    否则 CDN 会因为缺 Referer / UA 把请求拒掉
    if (headers) {
        const forwardedUrl = ServiceManager.RequestForwarderService.forwardRequest(
            result,
            "GET",
            headers,
        );
        if (forwardedUrl) {
            result = forwardedUrl;
            headers = null;
        } else if (!headers["Authorization"]) {
            result = encodeUrlHeaders(result, headers);
            headers = null;
        }
    }

    return { url: result, headers };
}
