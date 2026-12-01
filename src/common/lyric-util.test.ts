import { test } from "node:test";
import assert from "node:assert/strict";
import { hasBilingualText, isBilingualLyric } from "./lyric-util.ts";

test("有独立翻译字段的算双语", () => {
    assert.equal(
        isBilingualLyric("[00:00.00]我曾经跨过山和大海", "[00:00.00]I once crossed the sea"),
        true,
    );
});

test("只有原文、纯中文的不算双语", () => {
    assert.equal(
        isBilingualLyric("[00:00.00]我曾经跨过山和大海\n[00:05.00]也穿过人头攒动的海"),
        false,
    );
});

test("只有原文、纯英文的不算双语", () => {
    assert.equal(
        isBilingualLyric("[00:00.00]I once crossed the sea\n[00:05.00]and the mountains"),
        false,
    );
});

test("同一行里中英混排（合并式双语）算双语", () => {
    const raw = [
        "[00:00.00]我曾经跨过山和大海 (I once crossed the sea)",
        "[00:05.00]也穿过人头攒动的海 (and the crowded sea)",
    ].join("\n");
    assert.equal(isBilingualLyric(raw), true);
});

test("中文行与英文行交替（分行式双语）算双语", () => {
    const raw = [
        "[00:00.00]我曾经跨过山和大海",
        "[00:00.00]I once crossed the sea and the mountains",
        "[00:05.00]也穿过人头攒动的海",
        "[00:05.00]I also crossed the crowded sea",
    ].join("\n");
    assert.equal(isBilingualLyric(raw), true);
});

test("元信息里的英文歌手名不算双语", () => {
    const raw = [
        "[ti:晴天]",
        "[ar:周杰伦 Jay Chou]",
        "[00:00.00]故事的小黄花",
        "[00:05.00]从出生那年就飘着",
        "[00:10.00]童年的荡秋千",
        "[00:15.00]随记忆一直晃到现在",
    ].join("\n");
    assert.equal(isBilingualLyric(raw), false);
});

test("只有一行混排不算（可能是偶然的一个英文缩写）", () => {
    const raw = [
        "[00:00.00]我曾经跨过山和大海 (I once crossed)",
        "[00:05.00]也穿过人头攒动的海",
        "[00:10.00]我曾经拥有着一切",
    ].join("\n");
    assert.equal(isBilingualLyric(raw), false);
});

test("空歌词不算双语", () => {
    assert.equal(isBilingualLyric("", ""), false);
    assert.equal(isBilingualLyric(null, null), false);
    assert.equal(isBilingualLyric(undefined, undefined), false);
});

test("hasBilingualText 与 isBilingualLyric 对同一段文字的判断一致", () => {
    const raw = [
        "[00:00.00]我曾经跨过山和大海",
        "[00:00.00]I once crossed the sea",
        "[00:05.00]也穿过人头攒动的海",
        "[00:05.00]I also crossed the crowded sea",
    ].join("\n");
    assert.equal(hasBilingualText(raw), true);
    assert.equal(isBilingualLyric(raw), true);
    assert.equal(hasBilingualText("[00:00.00]纯中文的一行"), false);
});

test("中英各只有一行时不算双语（零星一两句英文说明不了什么）", () => {
    const raw = [
        "[00:00.00]我曾经跨过山和大海",
        "[00:05.00]Hello",
        "[00:10.00]也穿过人头攒动的海",
    ].join("\n");
    assert.equal(isBilingualLyric(raw), false);
});
