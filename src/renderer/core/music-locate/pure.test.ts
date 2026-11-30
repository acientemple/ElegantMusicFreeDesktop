import { test } from "node:test";
import assert from "node:assert/strict";
import { pickLocateSheetId } from "./pure.ts";

const FAVORITE = "favorite";

test("从哪个歌单打开的就回哪个歌单", () => {
    const picked = pickLocateSheetId(
        [
            { id: FAVORITE, time: 100 },
            { id: "sheet-a", time: 50 },
            { id: "sheet-b", time: 10 },
        ],
        "sheet-a",
        FAVORITE,
    );
    assert.equal(picked, "sheet-a");
});

test("打开的歌单已经不放这首歌了，退回按时间挑", () => {
    const picked = pickLocateSheetId(
        [
            { id: FAVORITE, time: 100 },
            { id: "sheet-b", time: 10 },
        ],
        "sheet-a",
        FAVORITE,
    );
    // 「我喜欢」时间最新，但这次不选它
    assert.equal(picked, "sheet-b");
});

test("没有记录时不选「我喜欢」，挑别的歌单里最近加入的", () => {
    const picked = pickLocateSheetId(
        [
            { id: FAVORITE, time: 999 },
            { id: "sheet-a", time: 50 },
            { id: "sheet-b", time: 10 },
        ],
        null,
        FAVORITE,
    );
    assert.equal(picked, "sheet-a");
});

test("只有「我喜欢」装着这首歌时才定位到「我喜欢」", () => {
    const picked = pickLocateSheetId([{ id: FAVORITE, time: 999 }], null, FAVORITE);
    assert.equal(picked, FAVORITE);
});

test("打开的正是「我喜欢」，就回「我喜欢」", () => {
    const picked = pickLocateSheetId(
        [
            { id: FAVORITE, time: 100 },
            { id: "sheet-a", time: 50 },
        ],
        FAVORITE,
        FAVORITE,
    );
    assert.equal(picked, FAVORITE);
});

test("一个歌单都没有就返回 null", () => {
    assert.equal(pickLocateSheetId([], "sheet-a", FAVORITE), null);
    assert.equal(pickLocateSheetId([], null, FAVORITE), null);
});
