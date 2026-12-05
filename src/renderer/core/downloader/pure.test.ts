import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    buildDownloadFileName,
    clampDownloadConcurrency,
    DOWNLOAD_CONCURRENCY_LIMIT,
    extractMediaExtension,
    isCompleteDownload,
    isReservedWindowsName,
    shouldQueueDownload,
    stripExtension,
} from "./pure.ts";

describe("下载文件名安全化", () => {
    it("歌名歌手里的非法字符换成下划线", () => {
        const name = buildDownloadFileName("a/b\\c?d*e\"f<g>h:i", "artist");
        assert.ok(!/[\\/?"*<>|:]/.test(name), `实际：${name}`);
    });

    it("正常歌名歌手保持可读", () => {
        assert.equal(buildDownloadFileName("晴天", "周杰伦"), "晴天-周杰伦");
    });

    it("结尾的点与空格被去掉", () => {
        // 歌名与歌手分别规整 —— 各自的结尾点与空格都会先被去掉
        assert.equal(buildDownloadFileName("song. ", "artist"), "song-artist");
        assert.equal(buildDownloadFileName("song", "art ist "), "song-art ist");
        assert.equal(buildDownloadFileName("s", "art."), "s-art");
    });

    it("保留设备名加前缀", () => {
        // 歌名与歌手分别规整，所以 CON 这一段会被单独加前缀
        assert.equal(buildDownloadFileName("CON", "artist"), "_CON-artist");
        assert.equal(buildDownloadFileName("nul", "artist"), "_nul-artist");
        assert.equal(buildDownloadFileName("CON", ""), "_CON-");
    });

    it("空标题空歌手不崩", () => {
        assert.equal(buildDownloadFileName(null, null), "-");
        assert.equal(buildDownloadFileName(undefined, undefined), "-");
    });
});

describe("Windows 保留设备名", () => {
    it("常见设备名被识别", () => {
        for (const name of ["CON", "PRN", "AUX", "NUL", "COM1", "LPT9"]) {
            assert.equal(isReservedWindowsName(name), true, name);
        }
    });

    it("大小写不敏感", () => {
        assert.equal(isReservedWindowsName("con"), true);
        assert.equal(isReservedWindowsName("Com3"), true);
    });

    it("带扩展名也算", () => {
        assert.equal(isReservedWindowsName("CON.txt"), true);
    });

    it("普通名字不是设备名", () => {
        assert.equal(isReservedWindowsName("CONCERT"), false);
        assert.equal(isReservedWindowsName("COM0"), false);
        assert.equal(isReservedWindowsName("LPT10"), false);
        assert.equal(isReservedWindowsName("song"), false);
    });
});

describe("扩展名提取", () => {
    it("从 URL 里取扩展名", () => {
        assert.equal(
            extractMediaExtension("https://x.com/path/song.mp3"),
            "mp3",
        );
        assert.equal(
            extractMediaExtension("https://x.com/path/song.FLAC?token=1"),
            "flac",
        );
    });

    it("取不到时用兜底值", () => {
        assert.equal(extractMediaExtension("https://x.com/path/song"), "mp3");
        assert.equal(extractMediaExtension(""), "mp3");
        assert.equal(extractMediaExtension(null), "mp3");
    });

    it("扩展名里的怪字符被去掉", () => {
        // %20 里的数字属于合法扩展名字符，会被保留
        assert.equal(
            extractMediaExtension("https://x.com/song.mp3%20evil"),
            "mp320evil",
        );
        assert.equal(
            extractMediaExtension("https://x.com/song.mp3!@#"),
            "mp3",
        );
    });

    it("兜底值可自定义", () => {
        assert.equal(extractMediaExtension("https://x.com/song", "flac"), "flac");
    });

    it("查询串里的点不算扩展名", () => {
        assert.equal(
            extractMediaExtension("https://x.com/song?a=b.c"),
            "mp3",
        );
    });
});

describe("并发数钳制", () => {
    it("正常值原样返回", () => {
        assert.equal(clampDownloadConcurrency(5), 5);
        assert.equal(clampDownloadConcurrency(10), 10);
    });

    it("小于 1 抬到 1", () => {
        assert.equal(clampDownloadConcurrency(0), 1);
        assert.equal(clampDownloadConcurrency(-3), 1);
    });

    it("超过上限压到上限", () => {
        assert.equal(clampDownloadConcurrency(999), DOWNLOAD_CONCURRENCY_LIMIT);
    });

    it("非数字用兜底值", () => {
        assert.equal(clampDownloadConcurrency("abc"), 5);
        assert.equal(clampDownloadConcurrency(NaN), 5);
        assert.equal(clampDownloadConcurrency(undefined), 5);
        assert.equal(clampDownloadConcurrency(Infinity), 5);
    });

    it("小数向下取整", () => {
        assert.equal(clampDownloadConcurrency(3.7), 3);
    });

    it("兜底值可自定义", () => {
        assert.equal(clampDownloadConcurrency("abc", 8), 8);
    });
});

describe("下载完整性判定", () => {
    it("实际时长足够算完整", () => {
        assert.equal(isCompleteDownload(200, 180), true);
    });

    it("实际时长明显偏短算不完整", () => {
        // 只拿到 30 秒，标称 180 秒
        assert.equal(isCompleteDownload(30, 180), false);
    });

    it("临界值按比例算", () => {
        // 标称 100，比例 0.5 → 50 秒以上算完整
        assert.equal(isCompleteDownload(50, 100), true);
        assert.equal(isCompleteDownload(49, 100), false);
    });

    it("没有标称时长不拦", () => {
        assert.equal(isCompleteDownload(1, null), true);
        assert.equal(isCompleteDownload(1, undefined), true);
        assert.equal(isCompleteDownload(1, 0), true);
    });

    it("量不出时长不拦", () => {
        assert.equal(isCompleteDownload(0, 180), true);
        assert.equal(isCompleteDownload(NaN, 180), true);
    });

    it("比例可自定义", () => {
        assert.equal(isCompleteDownload(60, 180, 0.2), true);
        assert.equal(isCompleteDownload(60, 180, 0.9), false);
    });
});

describe("待下载项筛选", () => {
    const ctx = (overrides: any = {}) => ({
        isDownloaded: () => false,
        localPlatform: "本地",
        queuedKeys: new Set<string>(),
        ...overrides,
    });

    it("普通歌曲要下载", () => {
        assert.equal(
            shouldQueueDownload({ platform: "netease", id: "1" }, ctx()),
            true,
        );
    });

    it("本地音乐不下载", () => {
        assert.equal(
            shouldQueueDownload({ platform: "本地", id: "1" }, ctx()),
            false,
        );
    });

    it("已下载的不重复下", () => {
        const c = ctx({ isDownloaded: () => true });
        assert.equal(
            shouldQueueDownload({ platform: "netease", id: "1" }, c),
            false,
        );
    });

    it("同一批里重复的只下一次", () => {
        const c = ctx();
        assert.equal(
            shouldQueueDownload({ platform: "netease", id: "1" }, c),
            true,
        );
        assert.equal(
            shouldQueueDownload({ platform: "netease", id: "1" }, c),
            false,
        );
    });

    it("空项不下载", () => {
        assert.equal(shouldQueueDownload(null, ctx()), false);
        assert.equal(shouldQueueDownload(undefined, ctx()), false);
    });
});

describe("去扩展名", () => {
    it("去掉最后一个点之后的部分", () => {
        assert.equal(stripExtension("song.mp3"), "song");
        assert.equal(stripExtension("a.b.c"), "a.b");
    });

    it("没有扩展名时原样返回", () => {
        assert.equal(stripExtension("song"), "song");
    });

    it("点开头时不截断", () => {
        assert.equal(stripExtension(".gitignore"), ".gitignore");
    });
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
it("导出契约：INCOMPLETE_RATIO 与 sanitizeFileNamePart", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.INCOMPLETE_RATIO, 0.5);
    assert.equal(m.sanitizeFileNamePart(null), "");
    assert.equal(m.sanitizeFileNamePart("song. "), "song");
    assert.equal(m.sanitizeFileNamePart("CON"), "_CON");
    assert.ok(!m.sanitizeFileNamePart("a/b:c").includes("/"));
});
