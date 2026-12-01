import { test } from "node:test";
import assert from "node:assert/strict";
import { decideSyncAction } from "./pure.ts";

test("服务端是空的：不导入（没东西可导，桌面版会把它推上来）", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
        }),
        "none",
    );
});

test("服务端空、但本地同步过：还是不导入", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: 10000,
        }),
        "none",
    );
});

test("从没同步过、服务端有东西：导入", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: 12345,
            lastSyncedUpdatedAt: null,
        }),
        "import",
    );
});

test("服务端版本号变了：重新导入（桌面版推了新歌单）", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: 20000,
            lastSyncedUpdatedAt: 10000,
        }),
        "import",
    );
});

test("服务端版本号没变：不重复导入", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: 10000,
            lastSyncedUpdatedAt: 10000,
        }),
        "none",
    );
});

test("服务端有东西但拿不到版本号：保守导入一次", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
        }),
        "import",
    );
});
