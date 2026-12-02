import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    LOCAL_BYPASS_RULES,
    resolveChromiumProxy,
    shouldBypassEnvProxy,
} from "./pure.ts";
import type { IProxyInput } from "./pure.ts";

describe("resolveChromiumProxy", () => {
    it("代理关闭时强制 direct（智能模式下绕过 WinINET 系统代理）", () => {
        assert.deepEqual(resolveChromiumProxy({ enabled: false }), { mode: "direct" });
    });

    it("代理开启但 host 为空时退回 direct", () => {
        assert.deepEqual(
            resolveChromiumProxy({ enabled: true, host: "", port: "7890" }),
            { mode: "direct" },
        );
    });

    it("代理开启但 host 非法时退回 direct", () => {
        assert.deepEqual(
            resolveChromiumProxy({ enabled: true, host: "http://[bad" }),
            { mode: "direct" },
        );
    });

    it("带协议的 host 生成 fixed_servers 配置", () => {
        const result = resolveChromiumProxy({
            enabled: true,
            host: "http://127.0.0.1",
            port: "15236",
        });
        assert.equal(result.mode, "fixed_servers");
        assert.equal(result.proxyRules, "http://127.0.0.1:15236");
        assert.equal(result.proxyBypassRules, LOCAL_BYPASS_RULES);
    });

    it("不带协议的 host 按 http 代理补全", () => {
        const result = resolveChromiumProxy({
            enabled: true,
            host: "127.0.0.1",
            port: "7890",
        });
        assert.equal(result.mode, "fixed_servers");
        assert.equal(result.proxyRules, "http://127.0.0.1:7890");
    });

    it("用户名密码被 URL 编码，避免特殊字符破坏 proxyRules", () => {
        const result = resolveChromiumProxy({
            enabled: true,
            host: "http://proxy.example.com",
            port: "8080",
            username: "user@name",
            password: "p@ss/word",
        });
        assert.equal(
            result.proxyRules,
            "http://user%40name:p%40ss%2Fword@proxy.example.com:8080",
        );
    });

    it("host 已带端口时，未另填 port 则保留原端口", () => {
        const result: IProxyInput = {
            enabled: true,
            host: "http://127.0.0.1:8888",
        };
        assert.equal(resolveChromiumProxy(result).proxyRules, "http://127.0.0.1:8888");
    });
});

describe("shouldBypassEnvProxy", () => {
    it("始终强制绕过环境变量代理", () => {
        assert.equal(shouldBypassEnvProxy({ enabled: false }), true);
        assert.equal(shouldBypassEnvProxy({ enabled: true, host: "http://127.0.0.1" }), true);
    });
});
