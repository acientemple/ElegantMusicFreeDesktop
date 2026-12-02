import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { looksLikeVersion, normalizeVersion } from "./pure.ts";

describe("版本号归一化", () => {
    it("剥掉 mf-v 前缀（本项目发版 tag 的格式）", () => {
        assert.equal(normalizeVersion("mf-v1.0.0-beta.6"), "1.0.0-beta.6");
    });

    it("剥掉 v 前缀（历史 tag 的格式）", () => {
        assert.equal(normalizeVersion("v1.0.0-beta.6"), "1.0.0-beta.6");
    });

    it("无前缀时原样返回", () => {
        assert.equal(normalizeVersion("1.0.0-beta.6"), "1.0.0-beta.6");
    });

    it("剥掉 mf- 前缀", () => {
        assert.equal(normalizeVersion("mf-1.0.0"), "1.0.0");
    });

    it("大小写不敏感", () => {
        assert.equal(normalizeVersion("MF-V1.0.0"), "1.0.0");
    });

    it("先剥长前缀，不会把 mf-v 拆成 mf- 再剩个 v", () => {
        assert.equal(normalizeVersion("mf-v2.0.0"), "2.0.0");
    });

    it("保留 beta 预发布后缀", () => {
        assert.equal(normalizeVersion("mf-v1.0.0-beta.6"), "1.0.0-beta.6");
    });

    it("去除首尾空白", () => {
        assert.equal(normalizeVersion("  mf-v1.0.0  "), "1.0.0");
    });

    it("空串与 undefined 安全", () => {
        assert.equal(normalizeVersion(""), "");
        assert.equal(normalizeVersion(undefined as unknown as string), "");
    });

    it("只有前缀没有版本号时不误剥", () => {
        assert.equal(normalizeVersion("mf-v"), "mf-v");
        assert.equal(normalizeVersion("v"), "v");
    });
});

describe("版本号形态判定", () => {
    it("接受带前缀的合法 semver", () => {
        assert.equal(looksLikeVersion("mf-v1.0.0-beta.6"), true);
        assert.equal(looksLikeVersion("v1.0.0"), true);
        assert.equal(looksLikeVersion("1.0.0"), true);
    });

    it("接受带 build metadata 的版本号", () => {
        assert.equal(looksLikeVersion("1.0.0-beta.6+build.7"), true);
    });

    it("拒绝非版本号字符串", () => {
        assert.equal(looksLikeVersion("latest"), false);
        assert.equal(looksLikeVersion(""), false);
        assert.equal(looksLikeVersion("mf-v"), false);
    });
});
