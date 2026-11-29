import { test } from "node:test";
import assert from "node:assert/strict";
import { isProxyAllowed } from "./proxy.ts";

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
