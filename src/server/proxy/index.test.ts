import { test } from "node:test";
import assert from "node:assert/strict";
import { buildForwardOptions, isProxyAllowed } from "./index.ts";

/** 一份够用的白名单 */
const allowList = ["music.126.net", "gtimg.cn", "kugou.com"];

test("白名单里的域名放行", () => {
    assert.equal(
        isProxyAllowed("https://m801.music.126.net/a.mp3", allowList),
        true,
    );
    assert.equal(isProxyAllowed("https://y.gtimg.cn/a.mp3", allowList), true);
    assert.equal(
        isProxyAllowed("https://fs.open.kugou.com/a.mp3", allowList),
        true,
    );
});

test("白名单外的域名拦下", () => {
    assert.equal(
        isProxyAllowed("https://example.com/a.mp3", allowList),
        false,
    );
    assert.equal(
        isProxyAllowed("https://internal.corp/api", allowList),
        false,
    );
});

test("后缀伪装拦下", () => {
    // 不是以 ".music.126.net" 结尾，是 "music.126.net" 恰好出现在中间
    assert.equal(
        isProxyAllowed("https://music.126.net.evil.com/a.mp3", allowList),
        false,
    );
    assert.equal(
        isProxyAllowed("https://notmusic.126.net.evil.com/a.mp3", allowList),
        false,
    );
});

test("白名单为空时放行全部", () => {
    assert.equal(isProxyAllowed("https://example.com/a.mp3", []), true);
});

test("协议不影响判定", () => {
    assert.equal(
        isProxyAllowed("http://m801.music.126.net/a.mp3", allowList),
        true,
    );
});

test("非法地址判否", () => {
    assert.equal(isProxyAllowed("这不是一个网址", allowList), false);
    assert.equal(isProxyAllowed("", allowList), false);
});

/*#region 转发参数 ----------------------------------------------*/

/** 浏览器发过来的头（公网部署时 host 是自己的域名） */
const browserHeaders = {
    host: "musicfree-web.onrender.com",
    accept: "*/*",
    "accept-encoding": "gzip, deflate, br",
    "accept-language": "zh-CN,zh;q=0.9",
    connection: "keep-alive",
    origin: "https://musicfree-web.onrender.com",
    referer: "https://musicfree-web.onrender.com/",
    cookie: "local=1",
    "sec-fetch-dest": "audio",
    "sec-fetch-mode": "no-cors",
    "sec-fetch-site": "same-origin",
    range: "bytes=0-65535",
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
};

test("Host 必须是目标域名，不能是本站域名", () => {
    // 用本站域名做 Host 会让 Node 拿它去比对上游证书的 altnames，
    // 直接 ERR_TLS_CERT_ALTNAME_INVALID → 代理 500。
    const options = buildForwardOptions(
        "https://ws.stream.qqmusic.qq.com/a.mp3",
        "GET",
        browserHeaders,
    );
    assert.equal(options.headers.host, "ws.stream.qqmusic.qq.com");
    assert.equal(options.servername, "ws.stream.qqmusic.qq.com");
});

test("SNI 用目标域名；IP 地址不设 SNI", () => {
    const ipOptions = buildForwardOptions(
        "http://1.2.3.4/a.mp3",
        "GET",
        browserHeaders,
    );
    assert.equal(ipOptions.servername, undefined);
    assert.equal(ipOptions.headers.host, "1.2.3.4");
});

test("插件给的 referer 必须保留（QQ 音乐靠它才不被 CDN 拒）", () => {
    const options = buildForwardOptions(
        "https://ws.stream.qqmusic.qq.com/a.mp3",
        "GET",
        browserHeaders,
        { referer: "https://y.qq.com/", "user-agent": "UA-from-plugin" },
    );
    assert.equal(options.headers.referer, "https://y.qq.com/");
    assert.equal(options.headers["user-agent"], "UA-from-plugin");
});

test("浏览器的 referer/origin/cookie 不外泄", () => {
    const options = buildForwardOptions(
        "https://m801.music.126.net/a.mp3",
        "GET",
        browserHeaders,
    );
    assert.equal(options.headers.referer, undefined);
    assert.equal(options.headers.origin, undefined);
    assert.equal(options.headers.cookie, undefined);
});

test("逐跳头不转发", () => {
    const options = buildForwardOptions(
        "https://m801.music.126.net/a.mp3",
        "GET",
        browserHeaders,
    );
    assert.equal(options.headers.connection, undefined);
    assert.equal(options.headers["sec-fetch-dest"], undefined);
});

test("Range 等普通头要转发（支持拖动进度）", () => {
    const options = buildForwardOptions(
        "https://m801.music.126.net/a.mp3",
        "GET",
        browserHeaders,
    );
    assert.equal(options.headers.range, "bytes=0-65535");
    assert.equal(options.headers.accept, "*/*");
});

/*#endregion*/
