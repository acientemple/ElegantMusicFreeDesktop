import { test } from "node:test";
import assert from "node:assert/strict";
import {
    isFullVersionCandidate,
    isPreviewDuration,
    isPreviewItem,
    isSameSong,
    pickFullVersion,
    pickSheetIdsWithSong,
    PREVIEW_MAX_DURATION,
} from "./pure.ts";

test("一分钟以内算片段，一分钟以上不算", () => {
    assert.equal(isPreviewDuration(30), true);
    assert.equal(isPreviewDuration(PREVIEW_MAX_DURATION), true);
    assert.equal(isPreviewDuration(PREVIEW_MAX_DURATION + 1), false);
    assert.equal(isPreviewDuration(240), false);
});

test("时长未知不判定成片段", () => {
    assert.equal(isPreviewDuration(undefined), false);
    assert.equal(isPreviewDuration(null), false);
    assert.equal(isPreviewDuration(0), false);
    assert.equal(isPreviewDuration(-1), false);
});

test("把毫秒当成秒返回的时长会被纠正", () => {
    // 30000 其实是 30 秒，是片段
    assert.equal(isPreviewDuration(30000), true);
    // 240000 其实是 240 秒，是整首
    assert.equal(isPreviewDuration(240000), false);
});

test("同一首歌的判定看平台与 id", () => {
    assert.equal(
        isSameSong({ platform: "a", id: "1" }, { platform: "a", id: "1" }),
        true,
    );
    assert.equal(
        isSameSong({ platform: "a", id: "1" }, { platform: "b", id: "1" }),
        false,
    );
    assert.equal(isSameSong(null, { platform: "a", id: "1" }), false);
});

test("候选得是明显更长的版本", () => {
    const original = { platform: "p", id: "1", duration: 60 };
    // 明显更长
    assert.equal(
        isFullVersionCandidate(original, {
            platform: "p",
            id: "2",
            duration: 240,
        }),
        true,
    );
    // 只是长了一点点，不算
    assert.equal(
        isFullVersionCandidate(original, {
            platform: "p",
            id: "3",
            duration: 100,
        }),
        false,
    );
    // 还是片段
    assert.equal(
        isFullVersionCandidate(original, {
            platform: "p",
            id: "4",
            duration: 45,
        }),
        false,
    );
    // 没有时长，判断不了
    assert.equal(
        isFullVersionCandidate(original, { platform: "p", id: "5" }),
        false,
    );
    // 它自己
    assert.equal(
        isFullVersionCandidate(original, {
            platform: "p",
            id: "1",
            duration: 240,
        }),
        false,
    );
});

test("原曲时长未知时，两分钟以上就算完整版", () => {
    assert.equal(
        isFullVersionCandidate(
            { platform: "p", id: "1" },
            { platform: "p", id: "2", duration: 150 },
        ),
        true,
    );
    assert.equal(
        isFullVersionCandidate(
            { platform: "p", id: "1" },
            { platform: "p", id: "2", duration: 100 },
        ),
        false,
    );
});

test("挑完整版时原唱优先", () => {
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 30 },
        [
            { platform: "q", id: "2", duration: 300 },
            {
                platform: "r",
                id: "3",
                duration: 240,
                isOriginArtist: true,
            },
        ],
    );
    assert.equal(picked?.id, "3");
});

test("同样不是原唱时选时长长的", () => {
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 30 },
        [
            { platform: "q", id: "2", duration: 200 },
            { platform: "r", id: "3", duration: 320 },
        ],
    );
    assert.equal(picked?.id, "3");
});

test("原唱里挑时长最接近原曲的，别选 DJ 混音版", () => {
    // 原曲《童年》声明 3:55（235 秒），实际只播 30 秒
    const original = { platform: "p", id: "1", duration: 235 };
    const picked = pickFullVersion(
        original,
        [
            // DJ 版：6 分半，比原曲长一大截
            {
                platform: "q",
                id: "2",
                duration: 389,
                isOriginArtist: true,
            },
            // 录音室版：时长跟原曲一致
            { platform: "r", id: "3", duration: 235, isOriginArtist: true },
        ],
        30,
    );
    assert.equal(picked?.id, "3");
});

test("原曲声明的时长不像正常歌曲长度时，按时长取长的", () => {
    // 声明只有 30 秒（平台把片段长度写成了歌曲长度），比不了接近度
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 30 },
        [
            { platform: "q", id: "2", duration: 200, isOriginArtist: true },
            { platform: "r", id: "3", duration: 320, isOriginArtist: true },
        ],
        30,
    );
    assert.equal(picked?.id, "3");
});

test("兜底源排最后，有正经音源就别用救场的", () => {
    const original = { platform: "p", id: "1", duration: 235 };
    const picked = pickFullVersion(
        original,
        [
            // 兜底源：原唱、时长也对得上，但它是救场的
            {
                platform: "bilibili",
                id: "2",
                duration: 235,
                isOriginArtist: true,
                isFallback: true,
            },
            // 平台官方版本：不是原唱，但也是正经音源
            { platform: "qq", id: "3", duration: 235 },
        ],
        30,
    );
    assert.equal(picked?.id, "3");
});

test("原唱也不该盖过「不是兜底」这一条", () => {
    // 兜底源是原唱、时长精确；正规源不是原唱
    // 兜底优先级的判断在原唱判定之前
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 235 },
        [
            {
                platform: "bilibili",
                id: "2",
                duration: 236,
                isOriginArtist: true,
                isFallback: true,
            },
            { platform: "qq", id: "3", duration: 240 },
        ],
        30,
    );
    assert.equal(picked?.id, "3");
});

test("只有兜底源时照样能用它救场", () => {
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 235 },
        [
            {
                platform: "bilibili",
                id: "2",
                duration: 240,
                isOriginArtist: true,
                isFallback: true,
            },
        ],
        30,
    );
    assert.equal(picked?.id, "2");
});

test("兜底源之间仍按原唱与时长排序", () => {
    const picked = pickFullVersion(
        { platform: "p", id: "1", duration: 235 },
        [
            { platform: "b", id: "2", duration: 300, isFallback: true },
            {
                platform: "b",
                id: "3",
                duration: 235,
                isOriginArtist: true,
                isFallback: true,
            },
        ],
        30,
    );
    assert.equal(picked?.id, "3");
});

test("没有合格的候选就返回 null", () => {
    assert.equal(
        pickFullVersion({ platform: "p", id: "1", duration: 30 }, []),
        null,
    );
    assert.equal(
        pickFullVersion({ platform: "p", id: "1", duration: 30 }, [
            { platform: "q", id: "2", duration: 20 },
        ]),
        null,
    );
});

test("换完整版要覆盖所有包含这首歌的歌单", () => {
    const song = { platform: "wy", id: "123" };
    const sheets = [
        { id: "favorite", musicList: [{ platform: "wy", id: "123" }] },
        { id: "sheet-a", musicList: [{ platform: "wy", id: "999" }] },
        {
            id: "sheet-b",
            musicList: [
                { platform: "wy", id: "123" },
                { platform: "qq", id: "456" },
            ],
        },
        { id: "sheet-c" },
    ];
    // sheet-a 里没有这首歌，不该被改；sheet-c 没有 musicList 也不能炸
    assert.deepStrictEqual(pickSheetIdsWithSong(sheets, song), [
        "favorite",
        "sheet-b",
    ]);
});

test("没有歌单、没有原曲时都不出错", () => {
    assert.deepStrictEqual(pickSheetIdsWithSong([], { platform: "a", id: "1" }), []);
    assert.deepStrictEqual(pickSheetIdsWithSong(null, null), []);
    assert.deepStrictEqual(
        pickSheetIdsWithSong([{ id: "x", musicList: [] }], null),
        [],
    );
});

test("声明时长短就是片段", () => {
    assert.equal(isPreviewItem(30), true);
    assert.equal(isPreviewItem(PREVIEW_MAX_DURATION), true);
    assert.equal(isPreviewItem(275), false);
    assert.equal(isPreviewItem(undefined), false);
    assert.equal(isPreviewItem(null), false);
});

test("声明的是完整时长、实际只有几十秒，也是片段", () => {
    // 最常见的试听片段：条目上写着 4:35，实际音频只有 30 秒
    assert.equal(isPreviewItem(275, 30), true);
    assert.equal(isPreviewItem(275, 45), true);
    assert.equal(isPreviewItem(275, 60), true);
    // 实测与声明一致 → 整首，不是片段
    assert.equal(isPreviewItem(275, 275), false);
    // 声明短、实测未知，也算片段
    assert.equal(isPreviewItem(30, undefined), true);
    // 两个都不知道，判断不了，不判定
    assert.equal(isPreviewItem(undefined, undefined), false);
});

test("长歌被截短也算片段，不只看绝对秒数", () => {
    // 声明 4:31、实际只有 68 秒：超过一分钟，但明显是截断的
    assert.equal(isPreviewItem(271, 68), true);
    // 刚好卡在比例边界上
    assert.equal(isPreviewItem(200, 120), true);
    assert.equal(isPreviewItem(200, 121), false);
    // 声明本来就不到两分钟 → 不适用比例判据，差得不多就当整首
    assert.equal(isPreviewItem(100, 80), false);
});

test("实测与声明一致就是整首，短歌不会被误判成片段", () => {
    // 儿歌：声明 45 秒、实测 45 秒，是整首
    assert.equal(isPreviewItem(45, 45), false);
    assert.equal(isPreviewItem(45, 44), false);
    assert.equal(isPreviewItem(45, 46), false);
    // 声明 45 秒、实测只播了 30 秒 → 被截短了
    assert.equal(isPreviewItem(45, 30), true);
});

test("原曲声明完整时长、实测只有几十秒时，真正的完整版要能选出来", () => {
    // 原曲声明 4:54、实测 30 秒 —— 完整版的时长就是 4:54
    const original = { platform: "p", id: "1", duration: 294 };
    const candidate = { platform: "p", id: "2", duration: 294, isOriginArtist: true };

    // 按声明时长当基准：候选得比 4:54 还长 60 秒，正常的完整版会被误杀
    assert.equal(pickFullVersion(original, [candidate]), null);

    // 按实测时长当基准：4:54 的完整版就够格了
    const picked = pickFullVersion(original, [candidate], 30);
    assert.equal(picked?.id, "2");
});

test("基准时长不会放过仍然是片段的候选", () => {
    const original = { platform: "p", id: "1", duration: 294 };
    // 候选也是 30 秒的片段，不管基准多小都不该选
    assert.equal(
        pickFullVersion(original, [{ platform: "p", id: "2", duration: 30 }], 30),
        null,
    );
    // 一分钟整也算片段
    assert.equal(
        pickFullVersion(original, [{ platform: "p", id: "2", duration: 60 }], 30),
        null,
    );
    // 超过一分钟、且达到下限才算
    assert.equal(
        pickFullVersion(original, [{ platform: "p", id: "2", duration: 130 }], 30)?.id,
        "2",
    );
});


// ── 导出契约（逐个补齐 pure 模块导出覆盖）──────────────────────
// 这些导出此前只被模块内部函数间接使用、测试里没有直接断言。
// 用动态 import 自包含地取到模块，避免改动上面的 import 列表。
test("导出契约：预览 / 全曲判定阈值", async () => {
    const m = await import("./pure.ts");
    assert.equal(m.PREVIEW_RATIO, 0.6);
    assert.equal(m.MIN_LONG_DURATION, 120);
    assert.equal(m.DURATION_MATCH_TOLERANCE, 2);
    assert.equal(m.MIN_EXTRA_SECONDS, 60);
    assert.equal(m.MIN_FULL_DURATION, 120);
});
