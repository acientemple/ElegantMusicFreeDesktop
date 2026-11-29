/**
 * 验证**已部署**的网页版服务端（公网地址）。
 *
 * 用法：node scripts/verify-web-deploy-public.js https://xxx.onrender.com
 *
 * 验的是部署之后才会暴露的问题：
 * - 容器里跑的是不是我们期望的那份构建产物
 * - 内置插件 / 内置主题有没有播种成功（Render 免费层是临时文件系统，重启会重新播种）
 * - 代理白名单在公网环境下是否真的生效（不能对外开成任意转发口）
 * - 歌单库能不能导出（换设备导入靠它）
 */
const base = (process.argv[2] || process.env.MUSICFREE_WEB_URL || "").replace(
    /\/+$/,
    "",
);

if (!base) {
    console.error(
        "用法：node scripts/verify-web-deploy-public.js https://<你的域名>",
    );
    process.exit(2);
}

let failed = 0;

async function probe(pathname, expectType) {
    const res = await fetch(`${base}${pathname}`, {
        headers: { accept: "*/*" },
    });
    const body = await res.text();
    const type = res.headers.get("content-type") ?? "";
    return { ok: res.status === 200 && type.includes(expectType), status: res.status, type, body };
}

function pass(desc, detail = "") {
    console.log(`[public] PASS ${desc}${detail ? " → " + detail : ""}`);
}

function fail(desc, detail = "") {
    failed++;
    console.log(`[public] FAIL ${desc}${detail ? " → " + detail : ""}`);
}

(async () => {
    console.log(`[public] 目标：${base}`);

    // ── 健康检查 ──
    try {
        const r = await probe("/api/health", "application/json");
        if (!r.ok) {
            fail("健康检查", `${r.status} ${r.type}`);
        } else {
            const data = JSON.parse(r.body);
            if (data.ok !== true) {
                fail("健康检查", `ok !== true (${r.body})`);
            } else {
                pass("健康检查", `plugins=${data.plugins} version=${data.version}`);
            }
        }
    } catch (e) {
        fail("健康检查", e.message);
        console.log(`[public] ${failed} 项失败`);
        process.exit(1);
    }

    // ── 静态资源 ──
    const cases = [
        ["/", "text/html", "SPA 首页"],
        ["/manifest.json", "application/json", "PWA manifest"],
        ["/sw.js", "javascript", "Service Worker"],
        ["/icons/icon-192.png", "image/png", "PWA 图标"],
        ["/lang/zh-CN.json", "application/json", "语言包"],
        ["/lang/en-US.json", "application/json", "语言包(en-US)"],
    ];
    for (const [pathname, type, desc] of cases) {
        try {
            const r = await probe(pathname, type);
            if (r.ok) {
                pass(desc, pathname);
            } else {
                fail(desc, `${pathname} → ${r.status} ${r.type}`);
            }
        } catch (e) {
            fail(desc, `${pathname} → ${e.message}`);
        }
    }

    // ── 插件 / 主题 ──
    try {
        const r = await probe("/api/plugins", "application/json");
        const list = JSON.parse(r.body);
        const arr = Array.isArray(list) ? list : list.plugins || [];
        if (arr.length >= 10) {
            pass("插件列表", `${arr.length} 个`);
        } else {
            fail("插件列表", `只有 ${arr.length} 个（内置插件没播种成功？）`);
        }
    } catch (e) {
        fail("插件列表", e.message);
    }

    try {
        const r = await probe("/api/theme/list", "application/json");
        const list = JSON.parse(r.body);
        const arr = Array.isArray(list) ? list : list.themes || [];
        if (arr.length >= 3) {
            pass("主题列表", arr.map((t) => t.name || t).join(", "));
        } else {
            fail("主题列表", `只有 ${arr.length} 套`);
        }
    } catch (e) {
        fail("主题列表", e.message);
    }

    // ── 歌单库 ──
    try {
        const r = await probe("/api/library/status", "application/json");
        const data = JSON.parse(r.body);
        pass(
            "歌单库",
            `${data.sheetCount ?? "?"} 个歌单 / ${data.musicCount ?? "?"} 首歌`,
        );
    } catch (e) {
        fail("歌单库状态", e.message);
    }

    try {
        const r = await probe("/api/library/export", "application/json");
        const data = JSON.parse(r.body);
        const sheets = Array.isArray(data.sheets) ? data.sheets.length : -1;
        if (sheets >= 0) {
            pass("歌单导出", `${sheets} 个歌单`);
        } else {
            fail("歌单导出", "返回结构不对");
        }
    } catch (e) {
        fail("歌单导出", e.message);
    }

    // ── 代理白名单 ──
    // 白名单外的域名必须被挡下（否则就是对外开放的转发口）
    try {
        const res = await fetch(
            `${base}/api/proxy?url=${encodeURIComponent("https://example.com/")}`,
        );
        const body = await res.text();
        if (body.includes("host not allowed")) {
            pass("代理白名单拦截", "白名单外域名被挡下");
        } else {
            fail("代理白名单拦截", `白名单外域名没被挡（${res.status}）`);
        }
    } catch (e) {
        fail("代理白名单拦截", e.message);
    }

    // 白名单内的域名不该被自己的守卫挡下（上游自己的 403 会被原样转发，那不算问题）
    try {
        const res = await fetch(
            `${base}/api/proxy?url=${encodeURIComponent("https://music.126.net/")}`,
        );
        const body = await res.text();
        if (body.includes("host not allowed")) {
            fail("代理白名单放行", "music.126.net 被挡下了");
        } else {
            pass("代理白名单放行", `music.126.net → ${res.status}（上游响应，非本地守卫）`);
        }
    } catch (e) {
        fail("代理白名单放行", e.message);
    }

    console.log(
        failed ? `\n[public] ${failed} 项失败` : "\n[public] 全部通过",
    );
    process.exit(failed ? 1 : 0);
})();
