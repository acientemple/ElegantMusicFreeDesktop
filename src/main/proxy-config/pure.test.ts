import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    DOMESTIC_MUSIC_DOMAINS,
    LOCAL_BYPASS_RULES,
    buildPacScript,
    hostFromUrl,
    isDomesticMusicHost,
    normalizeProxyAddress,
    resolveChromiumProxy,
    resolveSmartProxy,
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

describe("isDomesticMusicHost", () => {
    it("命中白名单根域名与子域名", () => {
        assert.equal(isDomesticMusicHost("c.y.qq.com"), true);
        assert.equal(isDomesticMusicHost("y.qq.com"), true);
        assert.equal(isDomesticMusicHost("qq.com"), true);
        assert.equal(isDomesticMusicHost("api.vkeys.cn"), true);
        assert.equal(isDomesticMusicHost("www.kuwo.cn"), true);
        assert.equal(isDomesticMusicHost("m801.music.126.net"), true);
    });

    it("带协议与端口时也能正确判定", () => {
        assert.equal(isDomesticMusicHost("https://c.y.qq.com:443/path"), true);
    });

    it("不误判相似域名与海外域名", () => {
        assert.equal(isDomesticMusicHost("notqq.com"), false);
        assert.equal(isDomesticMusicHost("qq.com.evil.net"), false);
        assert.equal(isDomesticMusicHost("lrclib.net"), false);
        assert.equal(isDomesticMusicHost("music.apple.com"), false);
        assert.equal(isDomesticMusicHost(""), false);
    });

    it("白名单覆盖设计文档列出的域名", () => {
        for (const domain of ["qq.com", "kuwo.cn", "kugou.com", "vkeys.cn", "injahow.cn", "126.net"]) {
            assert.ok(DOMESTIC_MUSIC_DOMAINS.includes(domain), `缺少 ${domain}`);
        }
    });
});

describe("hostFromUrl", () => {
    it("提取主机名并转小写", () => {
        assert.equal(hostFromUrl("https://C.Y.QQ.com/a?b=1"), "c.y.qq.com");
    });
    it("非法 URL 返回空串", () => {
        assert.equal(hostFromUrl("not a url"), "");
    });
});

describe("normalizeProxyAddress", () => {
    it("无协议 host 补 http 并输出 host:port", () => {
        assert.equal(normalizeProxyAddress("127.0.0.1", "15236"), "127.0.0.1:15236");
    });
    it("带协议的 URL 去掉前缀", () => {
        assert.equal(normalizeProxyAddress("http://localhost:7890"), "localhost:7890");
    });
    it("认证信息被编码并保留", () => {
        assert.equal(
            normalizeProxyAddress("proxy.example.com", "8080", "u@ser", "p/ss"),
            "u%40ser:p%2Fss@proxy.example.com:8080",
        );
    });
    it("空 host 返回 null", () => {
        assert.equal(normalizeProxyAddress(null), null);
        assert.equal(normalizeProxyAddress(""), null);
    });
});

describe("buildPacScript", () => {
    it("可用代理时生成 PROXY 规则", () => {
        const pac = buildPacScript("127.0.0.1:15236");
        assert.match(pac, /function FindProxyForURL/);
        assert.match(pac, /PROXY/);
        assert.match(pac, /"127\.0\.0\.1:15236"/);
    });
    it("无代理时只返回 DIRECT", () => {
        const pac = buildPacScript(null);
        assert.match(pac, /var proxy = null/);
        assert.match(pac, /return "DIRECT"/);
    });
    it("白名单域名被写进脚本", () => {
        const pac = buildPacScript("127.0.0.1:15236");
        assert.match(pac, /"qq\.com"/);
        assert.match(pac, /"kuwo\.cn"/);
    });
});

describe("resolveSmartProxy", () => {
    it("智能模式 + 自动发现代理 → PAC 脚本", () => {
        const r = resolveSmartProxy({
            manualEnabled: false,
            smartEnabled: true,
            discovered: "127.0.0.1:15236",
        });
        assert.equal(r.enabled, true);
        assert.equal(r.source, "discovered");
        assert.equal(r.chromium.mode, "pac_script");
        assert.ok(r.chromium.pacScript);
        assert.equal(r.directDomainCount, DOMESTIC_MUSIC_DOMAINS.length);
    });

    it("手动代理优先于自动发现", () => {
        const r = resolveSmartProxy({
            manualEnabled: true,
            manualHost: "127.0.0.1",
            manualPort: "7890",
            smartEnabled: true,
            discovered: "127.0.0.1:15236",
        });
        assert.equal(r.source, "manual");
        assert.equal(r.proxyUrl, "127.0.0.1:7890");
    });

    it("无代理时智能模式退化为全直连 PAC", () => {
        const r = resolveSmartProxy({ manualEnabled: false, smartEnabled: true });
        assert.equal(r.enabled, false);
        assert.equal(r.source, "none");
        assert.equal(r.chromium.mode, "pac_script");
        assert.match(r.chromium.pacScript!, /return "DIRECT"/);
    });

    it("关闭智能分流时仅用手动代理，忽略自动发现", () => {
        const r = resolveSmartProxy({
            manualEnabled: false,
            smartEnabled: false,
            discovered: "127.0.0.1:15236",
        });
        assert.equal(r.chromium.mode, "direct");
        assert.equal(r.directDomainCount, 0);
    });

    it("关闭智能分流 + 手动开启 → fixed_servers 原行为", () => {
        const r = resolveSmartProxy({
            manualEnabled: true,
            manualHost: "127.0.0.1",
            manualPort: "15236",
            smartEnabled: false,
        });
        assert.equal(r.chromium.mode, "fixed_servers");
        assert.equal(r.chromium.proxyRules, "127.0.0.1:15236");
        assert.equal(r.directDomainCount, 0);
    });
});
