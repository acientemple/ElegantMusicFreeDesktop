/**
 * BaiduDock（古楼亭）Web 的 Service Worker。
 *
 * 目标只有一个：**离线时还能打开应用壳**，并且别把旧版本缓存住。
 *
 * 缓存策略：
 * - 导航请求（打开页面）：网络优先，断网时回落到缓存的 index.html
 * - 静态资源：缓存优先。webpack 的产物文件名带 contenthash，
 *   内容变了文件名就变，不会拿到旧文件
 * - 接口请求（/api/**）：一律不缓存 —— 歌单、插件、音源都要实时
 * - 语言包（/lang/**）：也不缓存 —— 文案一改就必须立刻生效，
 *   缓存住旧语言包会让界面显示成原始的 key（比如 "web.mobile_tab.search"）
 * - 跨域请求：交给浏览器自己处理
 */

const CACHE_NAME = "musicfree-web-v2";

/** 安装时预缓存的东西 */
const PRECACHE = [
    "/",
    "/index.html",
    "/manifest.json",
    "/icons/icon-192.png",
    "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then((cache) =>
                // 逐个加：一个 404 不该让整个安装失败
                Promise.all(
                    PRECACHE.map((url) =>
                        cache.add(url).catch(() => undefined),
                    ),
                ),
            )
            .then(() => self.skipWaiting()),
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key !== CACHE_NAME)
                        .map((key) => caches.delete(key)),
                ),
            )
            .then(() => self.clients.claim()),
    );
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") {
        return;
    }

    let url;
    try {
        url = new URL(request.url);
    } catch {
        return;
    }

    // 跨域请求不碰
    if (url.origin !== self.location.origin) {
        return;
    }

    // 接口一律走网络：歌单、插件、音源代理都不能吃缓存
    if (url.pathname.startsWith("/api/")) {
        return;
    }

    // 语言包也走网络：文案改动要立刻生效
    if (url.pathname.startsWith("/lang/")) {
        return;
    }

    // 打开页面：网络优先，断网回落到缓存
    if (request.mode === "navigate") {
        event.respondWith(
            fetch(request).catch(() =>
                caches.match("/index.html").then((cached) => cached),
            ),
        );
        return;
    }

    // 静态资源：缓存优先，拿到新的顺手存一份
    event.respondWith(
        caches.match(request).then((cached) => {
            if (cached) {
                return cached;
            }
            return fetch(request).then((response) => {
                if (response && response.ok && response.type === "basic") {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(request, copy);
                    });
                }
                return response;
            });
        }),
    );
});
