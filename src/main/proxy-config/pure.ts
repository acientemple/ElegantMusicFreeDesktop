/**
 * 代理配置归一化（纯逻辑，零依赖）。
 *
 * 背景：智能模式的 VPN 只在 WinINET（系统代理）层面挂了代理，Chromium 默认跟随它。
 * 主进程的 axios 走 Node 网络栈，不受 WinINET 影响；但渲染进程用 `new Audio()`
 * 加载音源直链，走的是 Chromium 网络栈 —— 于是开 VPN 时「搜索/取链正常、播放失效」。
 *
 * 解决办法：让应用自己接管 Chromium 的代理设置：
 * - 「网络代理」关闭 → 强制 direct，忽略 WinINET 系统代理（即智能模式下绕过 VPN）；
 * - 「网络代理」开启 → 按用户填写的 host/port 走代理，与 axios 行为一致。
 *
 * 这里只做配置对象的纯计算，不碰 electron / axios，方便单测。
 */

/** Electron `session.setProxy` 的配置，只取需要的字段 */
export interface IChromiumProxyConfig {
    mode: "direct" | "fixed_servers";
    proxyRules?: string;
    proxyBypassRules?: string;
}

/** 代理输入：与 AppConfig 的 network.proxy.* 一一对应 */
export interface IProxyInput {
    enabled: boolean;
    host?: string | null;
    port?: string | null;
    username?: string | null;
    password?: string | null;
}

/** 本机地址始终直连：避免代理软件自身、本地服务被打回代理造成回环 */
export const LOCAL_BYPASS_RULES = "<local>;localhost;127.*;10.*;172.16.*;192.168.*";

/**
 * 计算 Chromium 代理配置。
 *
 * 无效配置（关闭、或开启但 host 为空/非法 URL）一律返回 direct ——
 * 宁可直连，也不要让 Chromium 静默跟随一个用户已经关掉的系统代理。
 */
export function resolveChromiumProxy(input: IProxyInput): IChromiumProxyConfig {
    if (!input.enabled || !input.host) {
        return { mode: "direct" };
    }

    // 用户填写的 host 可能没有协议（如 "127.0.0.1"）。
    // new URL 对这种输入不会抛错，但会解析出奇怪的 protocol 与空 hostname，
    // 因此先按协议判断，必要时补 http:// 再解析。
    const looksAbsolute = /^https?:\/\//i.test(input.host);
    let url: URL;
    try {
        url = new URL(looksAbsolute ? input.host : `http://${input.host}`);
    } catch {
        return { mode: "direct" };
    }

    if (!url.hostname) {
        return { mode: "direct" };
    }

    if (input.port) {
        url.port = input.port;
    }
    if (input.username) {
        url.username = encodeURIComponent(input.username);
    }
    if (input.password) {
        url.password = encodeURIComponent(input.password);
    }

    return {
        mode: "fixed_servers",
        proxyRules: url.toString().replace(/\/$/, ""),
        proxyBypassRules: LOCAL_BYPASS_RULES,
    };
}

/**
 * 计算 axios 是否应强制不使用环境变量代理（HTTP_PROXY / HTTPS_PROXY）。
 *
 * 关闭时必须为 true：axios 在 Node 下会通过 proxy-from-env 读环境变量，
 * 若不显式关闭，即使 UI 显示「代理已关闭」仍可能走沙箱/系统注入的代理。
 * 开启时也为 true：此时代理由显式的 httpsAgent 指定，不能再叠加环境变量代理。
 */
export function shouldBypassEnvProxy(_input: IProxyInput): boolean {
    return true;
}
