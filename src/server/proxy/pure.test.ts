import { test } from "node:test";
import assert from "node:assert/strict";
import {
    classifyProxyFailure,
    PROXY_FAILURE_MESSAGE,
    PROXY_FAILURE_STATUS,
    PROXY_FIRST_BYTE_TIMEOUT_MS,
    PROXY_TIMEOUT_MS,
    resolveProxyTimeout,
} from "./pure.ts";

test("超时归为 gateway-timeout，状态码 504", () => {
    assert.equal(classifyProxyFailure(new Error("socket hang up")), "bad-gateway");
    assert.equal(
        classifyProxyFailure(new Error("upstream timeout"), true),
        "gateway-timeout",
    );
    assert.equal(PROXY_FAILURE_STATUS["gateway-timeout"], 504);
    assert.equal(PROXY_FAILURE_MESSAGE["gateway-timeout"], "Gateway Timeout");
});

test("连接被拒 / DNS 失败归为 bad-gateway，状态码 502", () => {
    assert.equal(
        classifyProxyFailure(Object.assign(new Error("x"), { code: "ECONNREFUSED" })),
        "bad-gateway",
    );
    assert.equal(
        classifyProxyFailure(Object.assign(new Error("x"), { code: "ENOTFOUND" })),
        "bad-gateway",
    );
    assert.equal(
        classifyProxyFailure(
            Object.assign(new Error("x"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }),
        ),
        "bad-gateway",
    );
    assert.equal(PROXY_FAILURE_STATUS["bad-gateway"], 502);
    assert.equal(PROXY_FAILURE_MESSAGE["bad-gateway"], "Bad Gateway");
});

test("错误码本身是超时时也归为 gateway-timeout", () => {
    assert.equal(
        classifyProxyFailure(Object.assign(new Error("x"), { code: "ETIMEDOUT" })),
        "gateway-timeout",
    );
    assert.equal(
        classifyProxyFailure(Object.assign(new Error("x"), { code: "ESOCKETTIMEDOUT" })),
        "gateway-timeout",
    );
});

test("消息里带 timeout 的也算超时", () => {
    assert.equal(
        classifyProxyFailure(new Error("Connection timed out")),
        "gateway-timeout",
    );
});

test("自己触发的超时优先于错误内容", () => {
    // 即使错误消息像连接失败，只要是我们主动销毁的，就是超时
    assert.equal(
        classifyProxyFailure(new Error("socket hang up"), true),
        "gateway-timeout",
    );
});

test("未知错误按 bad-gateway 处理", () => {
    assert.equal(classifyProxyFailure(undefined), "bad-gateway");
    assert.equal(classifyProxyFailure(null), "bad-gateway");
    assert.equal(classifyProxyFailure(new Error("boom")), "bad-gateway");
});

test("超时上限不会超过默认值", () => {
    assert.equal(resolveProxyTimeout(5000), 5000);
    assert.equal(resolveProxyTimeout(60000), PROXY_TIMEOUT_MS);
    assert.equal(resolveProxyTimeout(PROXY_TIMEOUT_MS), PROXY_TIMEOUT_MS);
});

test("非法上限退回默认值", () => {
    assert.equal(resolveProxyTimeout(0), PROXY_TIMEOUT_MS);
    assert.equal(resolveProxyTimeout(-1), PROXY_TIMEOUT_MS);
    assert.equal(resolveProxyTimeout(NaN), PROXY_TIMEOUT_MS);
});

test("首字节超时小于总超时", () => {
    assert.ok(PROXY_FIRST_BYTE_TIMEOUT_MS < PROXY_TIMEOUT_MS);
});
