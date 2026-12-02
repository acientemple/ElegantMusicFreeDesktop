import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    getAssetKind,
    isNewerThan,
    normalizeVersion,
    parseChangeLog,
    pickAsset,
    releaseToCandidate,
    selectBestCandidate,
} from "./parse.ts";
import type { IGithubAsset, IGithubRelease, IUpdateCandidate } from "./parse.ts";

/**
 * 真实 Release 的资产清单（取自 baidudock/ElegantMusicFreeDesktop
 * 的 mf-v1.0.0-beta.6）。用真实数据做回归，防止发布命名约定与
 * 更新器的资产挑选逻辑脱节。
 */
const realAssets: IGithubAsset[] = [
    {
        name: "MusicFree-1.0.0-beta.6-win32-x64-portable.zip",
        browser_download_url:
            "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/download/mf-v1.0.0-beta.6/MusicFree-1.0.0-beta.6-win32-x64-portable.zip",
        size: 116016549,
    },
    {
        name: "MusicFree-payload.7z",
        browser_download_url:
            "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/download/mf-v1.0.0-beta.6/MusicFree-payload.7z",
        size: 71843605,
    },
    {
        name: "MusicFreeSetup-1.0.0-beta.6.exe",
        browser_download_url:
            "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/download/mf-v1.0.0-beta.6/MusicFreeSetup-1.0.0-beta.6.exe",
        size: 83215086,
    },
    {
        name: "MusicFreeSetup-Online-1.0.0-beta.6.exe",
        browser_download_url:
            "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/download/mf-v1.0.0-beta.6/MusicFreeSetup-Online-1.0.0-beta.6.exe",
        size: 2378748,
    },
];

const realRelease: IGithubRelease = {
    tag_name: "mf-v1.0.0-beta.6",
    name: "MusicFree 1.0.0-beta.6",
    body: "## 本期更新\n- 安装版支持应用内自动更新\n",
    prerelease: false,
    draft: false,
    published_at: "2026-12-02T14:22:13Z",
    html_url:
        "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/tag/mf-v1.0.0-beta.6",
    assets: realAssets,
};

describe("资产挑选", () => {
    it("win32-x64 优先挑 portable.zip", () => {
        const picked = pickAsset(realAssets, "win32-x64");
        assert.equal(picked?.name, "MusicFree-1.0.0-beta.6-win32-x64-portable.zip");
    });

    it("无匹配平台时返回 null", () => {
        assert.equal(pickAsset(realAssets, "darwin-arm64"), null);
    });

    it("无法识别的平台 token 返回 null", () => {
        assert.equal(pickAsset(realAssets, null), null);
    });

    it("payload.7z 与 setup.exe 不会被误认成 portable.zip", () => {
        assert.equal(getAssetKind("MusicFree-payload.7z", "win32-x64"), null);
        assert.equal(
            getAssetKind("MusicFreeSetup-1.0.0-beta.6.exe", "win32-x64"),
            null,
        );
    });
});

describe("Release 解析", () => {
    it("从 mf-v 前缀的 tag 里正确取出版本号", () => {
        const candidate = releaseToCandidate(realRelease, "win32-x64");
        assert.equal(candidate?.version, "1.0.0-beta.6");
    });

    it("候选带上可下载的资产地址", () => {
        const candidate = releaseToCandidate(realRelease, "win32-x64");
        assert.equal(
            candidate?.download[0],
            realAssets[0].browser_download_url,
        );
        assert.equal(candidate?.assetName, realAssets[0].name);
    });

    it("变更日志按行拆分且去空行", () => {
        assert.deepEqual(parseChangeLog(realRelease.body), [
            "## 本期更新",
            "- 安装版支持应用内自动更新",
        ]);
    });

    it("空 body 返回空数组", () => {
        assert.deepEqual(parseChangeLog(""), []);
    });
});

describe("候选筛选", () => {
    it("mf-v 前缀的版本能被判定为比当前版本新", () => {
        // 这是曾经的真实缺陷：mf-v 前缀未剥除时 semver 解析失败，
        // 被兜底成 false，导致「检查更新」永远显示已是最新。
        assert.equal(normalizeVersion("mf-v1.0.0-beta.6"), "1.0.0-beta.6");
        assert.equal(isNewerThan("1.0.0-beta.6", "1.0.0-beta.5"), true);
    });

    it("同版本不算更新", () => {
        assert.equal(isNewerThan("1.0.0-beta.6", "1.0.0-beta.6"), false);
    });

    it("非法版本号被判为不是更新", () => {
        assert.equal(isNewerThan("not-a-version", "1.0.0-beta.5"), false);
    });

    it("从候选列表里选出 semver 最高的一个", () => {
        const candidates: IUpdateCandidate[] = [
            { version: "1.0.0-beta.6", changeLog: [], download: [] },
            { version: "1.0.0-beta.4", changeLog: [], download: [] },
            { version: "1.0.0-beta.5", changeLog: [], download: [] },
        ];
        const best = selectBestCandidate(candidates, "1.0.0-beta.3");
        assert.equal(best?.version, "1.0.0-beta.6");
    });

    it("没有比当前版本新的候选时返回 null", () => {
        const candidates: IUpdateCandidate[] = [
            { version: "1.0.0-beta.4", changeLog: [], download: [] },
        ];
        assert.equal(selectBestCandidate(candidates, "1.0.0-beta.6"), null);
    });

    it("用真实 Release 数据端到端验证：beta.5 应检出 beta.6", () => {
        const candidate = releaseToCandidate(realRelease, "win32-x64");
        assert.ok(candidate);
        const best = selectBestCandidate([candidate], "1.0.0-beta.5");
        assert.equal(best?.version, "1.0.0-beta.6");
        assert.equal(
            best?.download[0],
            "https://github.com/baidudock/ElegantMusicFreeDesktop/releases/download/mf-v1.0.0-beta.6/MusicFree-1.0.0-beta.6-win32-x64-portable.zip",
        );
    });
});
