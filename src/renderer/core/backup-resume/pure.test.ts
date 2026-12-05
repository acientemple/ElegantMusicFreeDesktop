import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    buildResumePlan,
    InvalidBackupPayloadError,
    isValidMusicItem,
    normalizeSheetTitle,
    parseBackupPayload,
} from "./pure.ts";

const DEFAULT_ID = "default-sheet-id";

describe("备份结构校验", () => {
    it("接受合法的备份 JSON 字符串", () => {
        const raw = JSON.stringify({
            musicSheets: [
                { id: "a", title: "歌单A", musicList: [] },
                { id: "b", title: "歌单B" },
            ],
        });
        const sheets = parseBackupPayload(raw);
        assert.equal(sheets.length, 2);
    });

    it("兼容带 UTF-8 BOM 的文本", () => {
        const raw = "\uFEFF{\"musicSheets\": []}";
        assert.deepEqual(parseBackupPayload(raw), []);
    });

    it("拒绝非法 JSON", () => {
        assert.throws(
            () => parseBackupPayload("{ not json"),
            InvalidBackupPayloadError,
        );
    });

    it("拒绝缺少 musicSheets 的内容", () => {
        assert.throws(
            () => parseBackupPayload(JSON.stringify({ foo: 1 })),
            InvalidBackupPayloadError,
        );
    });

    it("拒绝 musicSheets 不是数组的内容", () => {
        assert.throws(
            () => parseBackupPayload(JSON.stringify({ musicSheets: {} })),
            InvalidBackupPayloadError,
        );
    });

    it("拒绝歌单项不是对象的内容", () => {
        assert.throws(
            () => parseBackupPayload(JSON.stringify({ musicSheets: [null] })),
            InvalidBackupPayloadError,
        );
    });

    it("拒绝 musicList 不是数组的内容", () => {
        assert.throws(
            () =>
                parseBackupPayload(
                    JSON.stringify({
                        musicSheets: [{ id: "a", title: "A", musicList: "nope" }],
                    }),
                ),
            InvalidBackupPayloadError,
        );
    });

    it("拒绝标题不是字符串的内容", () => {
        assert.throws(
            () =>
                parseBackupPayload(
                    JSON.stringify({
                        musicSheets: [{ id: "a", title: 123 }],
                    }),
                ),
            InvalidBackupPayloadError,
        );
    });

    it("接受已解析的对象", () => {
        const sheets = parseBackupPayload({
            musicSheets: [{ id: "a", title: "A" }],
        });
        assert.equal(sheets.length, 1);
    });
});

describe("歌曲项有效性", () => {
    it("同时有 platform 与 id 才有效", () => {
        assert.equal(
            isValidMusicItem({ platform: "netease", id: "123" }),
            true,
        );
    });

    it("缺 platform 无效", () => {
        assert.equal(isValidMusicItem({ id: "123" }), false);
    });

    it("缺 id 无效", () => {
        assert.equal(isValidMusicItem({ platform: "netease" }), false);
    });

    it("空串无效", () => {
        assert.equal(isValidMusicItem({ platform: "", id: "" }), false);
    });

    it("null 与 undefined 无效", () => {
        assert.equal(isValidMusicItem(null), false);
        assert.equal(isValidMusicItem(undefined), false);
    });

    it("数组无效", () => {
        assert.equal(isValidMusicItem([]), false);
    });
});

describe("恢复计划构建", () => {
    it("默认歌单被单独挑出，不新建同名副本", () => {
        const plan = buildResumePlan(
            [
                { id: DEFAULT_ID, title: "我喜欢", musicList: [] },
                { id: "x", title: "歌单X", musicList: [] },
            ],
            DEFAULT_ID,
        );
        assert.equal(plan.sheets.length, 1);
        assert.equal(plan.sheets[0].title, "歌单X");
        assert.ok(plan.defaultSheet);
        assert.equal(plan.defaultSheet?.title, "我喜欢");
    });

    it("没有默认歌单时 defaultSheet 为 null", () => {
        const plan = buildResumePlan(
            [{ id: "x", title: "歌单X" }],
            DEFAULT_ID,
        );
        assert.equal(plan.defaultSheet, null);
    });

    it("无效歌曲被剔除并计入 droppedCount", () => {
        const plan = buildResumePlan(
            [
                {
                    id: "x",
                    title: "歌单X",
                    musicList: [
                        { platform: "netease", id: "1" },
                        null,
                        { platform: "netease" },
                        { id: "2" },
                        { platform: "kuwo", id: "3" },
                    ],
                },
            ],
            DEFAULT_ID,
        );
        assert.equal(plan.sheets[0].musicList.length, 2);
        assert.equal(plan.sheets[0].droppedCount, 3);
        assert.equal(plan.totalDropped, 3);
    });

    it("缺少 musicList 时视为空歌单", () => {
        const plan = buildResumePlan([{ id: "x", title: "歌单X" }], DEFAULT_ID);
        assert.deepEqual(plan.sheets[0].musicList, []);
        assert.equal(plan.sheets[0].droppedCount, 0);
    });

    it("标题为空时给兜底名", () => {
        const plan = buildResumePlan(
            [{ id: "x", title: "   " }],
            DEFAULT_ID,
        );
        assert.equal(plan.sheets[0].title, "导入的歌单");
    });

    it("没有标题时给兜底名", () => {
        const plan = buildResumePlan([{ id: "x" }], DEFAULT_ID);
        assert.equal(plan.sheets[0].title, "导入的歌单");
    });
});

describe("标题规整", () => {
    it("保留正常标题", () => {
        assert.equal(normalizeSheetTitle("我的歌单"), "我的歌单");
    });

    it("去掉首尾空白", () => {
        assert.equal(normalizeSheetTitle("  我的歌单  "), "我的歌单");
    });

    it("空标题走兜底", () => {
        assert.equal(normalizeSheetTitle(""), "导入的歌单");
        assert.equal(normalizeSheetTitle(undefined), "导入的歌单");
    });
});
