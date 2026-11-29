/**
 * 公网代理链路端到端测试（临时）。
 */
const base = (process.argv[2] || "https://musicfree-web.onrender.com").replace(
    /\/+$/,
);
const want = process.argv[3] || "酷狗";

async function postJson(pathname, body) {
    const res = await fetch(`${base}${pathname}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
}

(async () => {
    const plugins = await (await fetch(`${base}/api/plugins`)).json();
    const list = Array.isArray(plugins) ? plugins : plugins.plugins || [];
    const target = list.find((p) => `${p.platform || ""}${p.name || ""}`.includes(want));
    if (!target) {
        console.log("[e2e] 没找到插件：" + want);
        console.log("[e2e] 可用：" + list.map((p) => p.platform).join(", "));
        process.exit(1);
    }
    console.log(`[e2e] 插件：${target.platform} hash=${target.hash}`);

    const search = await postJson("/api/plugin/call", {
        hash: target.hash,
        platform: target.platform,
        method: "search",
        args: ["晴天", "page", 1],
    });
    const res0 = search.json?.result;
    const list0 = res0?.data || res0?.list || res0 || [];
    const song = Array.isArray(list0) ? list0[0] : null;
    if (!song) {
        console.log("[e2e] 搜索无结果：" + JSON.stringify(search.json).slice(0, 400));
        process.exit(1);
    }
    console.log(`[e2e] 搜索到：${song.name} / ${song.artist}`);

    const src = await postJson("/api/plugin/call", {
        hash: target.hash,
        platform: target.platform,
        method: "getMediaSource",
        args: [song, "standard"],
    });
    const source = src.json?.result;
    if (!source || !source.url) {
        console.log("[e2e] 没取到音源：" + JSON.stringify(src.json).slice(0, 400));
        process.exit(1);
    }
    console.log(`[e2e] 音源 host: ${new URL(source.url).host}`);
    console.log(`[e2e] 音源 headers: ${JSON.stringify(source.headers || source.userAgent || "无")}`);

    const viaProxy = `${base}/api/proxy?url=${encodeURIComponent(source.url)}`;
    for (const [label, url] of [
        ["直连 CDN      ", source.url],
        ["走服务端代理  ", viaProxy],
    ]) {
        try {
            const r = await fetch(url, { headers: { range: "bytes=0-65535" } });
            const buf = Buffer.from(await r.arrayBuffer());
            const ct = r.headers.get("content-type") || "";
            const audio =
                ct.includes("audio") ||
                ct.includes("mpeg") ||
                ct.includes("octet-stream");
            console.log(
                `[e2e] ${label} → ${r.status} ${ct} ${buf.length}B ${audio ? "✓ 音频字节" : "✗ 非音频: " + buf.toString("utf8").slice(0, 80)}`,
            );
        } catch (e) {
            console.log(`[e2e] ${label} → 失败 ${e.message}`);
        }
    }
    process.exit(0);
})();
