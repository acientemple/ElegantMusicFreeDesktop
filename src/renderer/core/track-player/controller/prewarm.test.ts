import test from "node:test";
import assert from "node:assert/strict";
import {
    shouldPrewarm,
    buildPrewarmHeaders,
    isPrewarmErrorFatal,
} from "./prewarm.ts";

test("http/https 音源可以预热", () => {
    assert.equal(
        shouldPrewarm("https://example.com/api/proxy?url=https%3A%2F%2Fcdn.x.com%2Fa.mp3"),
        true,
    );
    assert.equal(shouldPrewarm("http://localhost:8787/api/proxy?url=x"), true);
});

test("空地址不预热", () => {
    assert.equal(shouldPrewarm(null), false);
    assert.equal(shouldPrewarm(undefined), false);
    assert.equal(shouldPrewarm(""), false);
});

test("非 http 协议不预热（本地文件 / blob / data）", () => {
    assert.equal(shouldPrewarm("file:///C:/music/a.mp3"), false);
    assert.equal(shouldPrewarm("blob:http://localhost/uuid"), false);
    assert.equal(shouldPrewarm("data:audio/mpeg;base64,AAA"), false);
});

test("m3u8 不预热 —— 交给 hls.js 自己的 buffer 配置", () => {
    assert.equal(shouldPrewarm("https://cdn.x.com/a.m3u8"), false);
    assert.equal(shouldPrewarm("https://cdn.x.com/a.m3u8?token=abc"), false);
    // 代理地址里内层的 m3u8 也要能识别（URL 编码后的 %3F）
    assert.equal(
        shouldPrewarm("https://example.com/api/proxy?url=https%3A%2F%2Fcdn.x.com%2Fa.m3u8"),
        false,
    );
});

test("非法 URL 不预热", () => {
    assert.equal(shouldPrewarm("not a url"), false);
});

test("预热只带 Range 头，两个字节", () => {
    assert.deepEqual(buildPrewarmHeaders(), { Range: "bytes=0-1" });
});

test("预热失败一律不致命", () => {
    assert.equal(isPrewarmErrorFatal(new Error("network")), false);
    assert.equal(isPrewarmErrorFatal("timeout"), false);
});
