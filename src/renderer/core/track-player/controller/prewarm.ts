/**
 * 音源预热：在真正设置 audio.src 之前，先把「首字节」的代价付掉。
 *
 * ## 为什么有用
 *
 * 线上实测（Render 免费层 + 跨境链路，2026-12-04）：
 *
 * | 环节 | 耗时 |
 * | --- | --- |
 * | DNS + TCP | 1–2 ms |
 * | TTFB（首字节） | 1.4–2.0 秒 |
 * | 吞吐 | 61–180 KB/s，3 倍波动 |
 *
 * 流式播放的卡顿来自 TTFB 高 + 吞吐抖动。真正的播放请求如果能在
 * 用户点「播放」之前就已经建立好连接、拿到首段数据，就能省掉
 * 最贵的那一次 TTFB。
 *
 * ## 原理
 *
 * 浏览器对**同一个 URL** 的重复请求会：
 * 1. 复用已建立的 HTTP/2 连接（省掉 DNS + TCP + TLS）
 * 2. 命中 HTTP 缓存（我们的代理返回 `max-age=259200`）
 *
 * 所以先 `fetch(url, { Range: bytes=0-1 })`，只取两个字节，
 * 就能把连接和缓存都「预热」。随后 `audio.src = url` 的正式请求
 * 直接走热连接，省掉 1.4–2 秒。
 *
 * ## 为什么不直接预下载整首
 *
 * 那是 blob 模式（整首下完才播），恰好是我们要避免的。
 * 这里只取 2 字节，成本极小，目的只是握手与缓存。
 */

/** 预取范围：两个字节足够触发完整的连接建立与首包返回 */
const PREWARM_RANGE = "bytes=0-1";

/**
 * 判断一个音源地址是否值得预热。
 *
 * 排除的情况：
 * - 空地址 / 非 http(s)：本地文件、blob: 没有预热意义
 * - hls（.m3u8）：hls.js 有自己的加载器，预热的是 manifest 而非媒体段，
 *   收益不确定，交给 hls.js 自己的 buffer 配置处理
 *
 * @param url 已经过 resolveMediaUrl 改写的实际播放地址
 */
export function shouldPrewarm(url: string | null | undefined): boolean {
    if (!url) {
        return false;
    }
    // 代理地址是 http(s)，但内层 url 参数可能是 m3u8 —— 也要排除
    if (/\.m3u8(\?|$|%3F)/i.test(url)) {
        return false;
    }
    try {
        const parsed = new URL(url);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

/**
 * 为 fetch 构造预热请求头。
 *
 * 只带 Range，不复制音源的 Referer/UA —— 那些已经被编码进代理 URL 了
 * （见 resolveMediaUrl）。带上反而可能与代理拼接的头重复。
 */
export function buildPrewarmHeaders(): Record<string, string> {
    return { Range: PREWARM_RANGE };
}

/**
 * 预热请求失败时的处理策略。
 *
 * 预热是**纯优化**：失败不能阻断播放，也不该报错打扰用户。
 * 返回 false 表示「这次失败可以忽略」。
 */
export function isPrewarmErrorFatal(error: unknown): false {
    // 保留参数占位，便于将来按错误类型加日志分级；
    // 目前任何失败都忽略 —— 正式请求会自己重试并走正常错误路径。
    void error;
    return false;
}
