/**
 * 判断音频元素的音源是否与页面同源。
 *
 * 为什么需要它：
 * 可视化分析器的回退策略 B 用 `createMediaElementSource()` 接管元素音频，
 * 而这个 API **一旦调用，元素的音频就只能经由它到达扬声器**——
 * 音源跨域时整播放器会静音。
 *
 * 所以策略 B 只能在「确定同源」时使用：
 * - `blob:` —— blob URL 继承创建它的文档的 origin，天然同源
 * - `data:` —— 内联数据，不污染 origin
 * - http/https 且 origin 与页面完全一致
 *
 * 网页版的音源是 `/api/proxy?url=...`，与页面同源 → 可以安全走策略 B
 * （iOS Safari 不支持 `captureStream()`，策略 B 是它唯一的路）。
 * 桌面版直连 CDN（跨域）→ 判定不通过，正确落到「此音源无法可视化」。
 *
 * 纯函数，不依赖 DOM，`node:test` 可直接测。
 */

/** origin 是不是「不透明」（opaque）——file:// 之类 */
function isOpaqueOrigin(origin: string): boolean {
    return !origin || origin === "null";
}

/**
 * 音源是否与页面同源。
 *
 * @param src 音频元素的 src（相对地址也认，按 baseUrl 解析）
 * @param baseUrl 相对地址的解析基准，通常是 `document.baseURI`
 * @param pageOrigin 页面自身的 origin，通常是 `window.location.origin`
 */
export function isSameOriginMedia(
    src: string | null | undefined,
    baseUrl: string,
    pageOrigin: string,
): boolean {
    if (!src) {
        return false;
    }
    const trimmed = src.trim();
    if (!trimmed) {
        return false;
    }

    // blob: / data: 不需要拿 origin 比
    if (/^blob:/i.test(trimmed)) {
        return true;
    }
    if (/^data:/i.test(trimmed)) {
        return true;
    }

    // 页面自身 origin 不透明时没法比较，一律判否
    if (isOpaqueOrigin(pageOrigin)) {
        return false;
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed, baseUrl || undefined);
    } catch {
        return false;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return false;
    }

    return parsed.origin === pageOrigin;
}
