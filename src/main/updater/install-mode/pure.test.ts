import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    fallbackStagingRoot,
    isAutoInstallable,
    resolveInstallMode,
    resolveStagingRoot,
} from "./pure.ts";

describe("分发形态判定", () => {
    it("已打包 + Windows + 有 portable 目录 = 便携版", () => {
        assert.equal(
            resolveInstallMode({
                packaged: true,
                platform: "win32",
                portableDirExists: true,
            }),
            "portable",
        );
    });

    it("已打包 + Windows + 无 portable 目录 = 安装版", () => {
        assert.equal(
            resolveInstallMode({
                packaged: true,
                platform: "win32",
                portableDirExists: false,
            }),
            "installed",
        );
    });

    it("开发态不支持自动安装", () => {
        assert.equal(
            resolveInstallMode({
                packaged: false,
                platform: "win32",
                portableDirExists: true,
            }),
            "unsupported",
        );
    });

    it("非 Windows 平台不支持自动安装", () => {
        for (const platform of ["darwin", "linux"]) {
            assert.equal(
                resolveInstallMode({
                    packaged: true,
                    platform,
                    portableDirExists: false,
                }),
                "unsupported",
            );
        }
    });

    it("只有便携版与安装版可以就地覆盖安装", () => {
        assert.equal(isAutoInstallable("portable"), true);
        assert.equal(isAutoInstallable("installed"), true);
        assert.equal(isAutoInstallable("unsupported"), false);
    });
});

describe("暂存目录选择", () => {
    const base = {
        programData: "C:\\ProgramData",
        tempDir: "C:\\Users\\someone\\AppData\\Local\\Temp",
        stamp: "2026-12-02-120000",
    };

    it("需要提权时用 ProgramData，提权前后都读得到", () => {
        const root = resolveStagingRoot(base, true);
        assert.equal(
            root,
            "C:\\ProgramData\\MusicFree\\update\\musicfree-update-2026-12-02-120000",
        );
    });

    it("不需要提权时用用户临时目录", () => {
        const root = resolveStagingRoot(base, false);
        assert.equal(
            root,
            "C:\\Users\\someone\\AppData\\Local\\Temp\\musicfree-update-2026-12-02-120000",
        );
    });

    it("ProgramData 不可用时退回用户临时目录", () => {
        const root = fallbackStagingRoot(base);
        assert.equal(
            root,
            "C:\\Users\\someone\\AppData\\Local\\Temp\\musicfree-update-2026-12-02-120000",
        );
    });

    it("尾部分隔符不会造成重复拼接", () => {
        const root = resolveStagingRoot(
            {
                ...base,
                programData: "C:\\ProgramData\\",
                tempDir: "C:\\Temp\\",
            },
            true,
        );
        assert.ok(!root.includes("ProgramData\\\\MusicFree"));
        assert.ok(root.startsWith("C:\\ProgramData\\MusicFree\\update\\"));
    });

    it("ProgramData 缺失时退到 C:\\ProgramData", () => {
        const root = resolveStagingRoot(
            {
                programData: "",
                tempDir: "C:\\Temp",
                stamp: "s",
            },
            true,
        );
        assert.ok(root.startsWith("\\MusicFree\\update\\"));
    });
});
