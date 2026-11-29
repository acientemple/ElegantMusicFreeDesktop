/**
 * 复现代理 500：本地起一个服务端，用**浏览器真实请求头**打 /api/proxy。
 * 重点是把 host 换成公网域名（模拟 Render 上的情况）。
 */
const http = require("http");
const { spawn } = require("child_process");
const path = require("path");

const port = 8801;
const target = process.argv[2] || "https://ws.stream.qqmusic.qq.com/";
const pluginHeaders = JSON.stringify({
    "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    referer: "https://y.qq.com/",
});

const child = spawn("node", [path.resolve(__dirname, "..", "out", "web-server", "index.js")], {
    cwd: path.resolve(__dirname, ".."),
    env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        MUSICFREE_DATA_DIR: path.join(require("os").tmpdir(), "mf-proxy-debug"),
        MUSICFREE_PROXY_ALLOWLIST: "music.126.net,qqmusic.qq.com,gtimg.cn",
    },
    stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
child.stdout.on("data", (c) => (log += c.toString()));
child.stderr.on("data", (c) => (log += c.toString()));

setTimeout(() => {
    const q = new URL(`http://127.0.0.1:${port}/api/proxy`);
    q.searchParams.set("url", target);
    q.searchParams.set("method", "GET");
    q.searchParams.set("headers", pluginHeaders);

    // 浏览器发过来的头（host 换成公网域名，模拟 Render）
    const req = http.request(
        {
            host: "127.0.0.1",
            port,
            path: q.pathname + q.search,
            method: "GET",
            headers: {
                host: "musicfree-web.onrender.com",
                accept: "*/*",
                "accept-encoding": "gzip, deflate, br, zstd",
                "accept-language": "zh-CN,zh;q=0.9",
                "cache-control": "no-cache",
                pragma: "no-cache",
                "sec-ch-ua": '"Chromium";v="122", "Not(A:Brand";v="24"',
                "sec-ch-ua-mobile": "?0",
                "sec-ch-ua-platform": '"Windows"',
                "sec-fetch-dest": "audio",
                "sec-fetch-mode": "no-cors",
                "sec-fetch-site": "same-origin",
                "user-agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
                referer: "https://musicfree-web.onrender.com/",
                range: "bytes=0-65535",
            },
        },
        (res) => {
            let n = 0;
            res.on("data", (c) => (n += c.length));
            res.on("end", () => {
                console.log(`[repro] 响应 ${res.statusCode} ${res.headers["content-type"]} ${n}B`);
                console.log("[repro] --- 服务端日志 ---");
                console.log(log.trim());
                child.kill();
                process.exit(0);
            });
        },
    );
    req.on("error", (e) => {
        console.log("[repro] 请求错误：" + e.message);
        console.log(log.trim());
        child.kill();
        process.exit(1);
    });
    req.end();
}, 4000);
