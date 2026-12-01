import { test } from "node:test";
import assert from "node:assert/strict";
import { decideSyncAction } from "./pure.ts";

test("服务端空的、本地有歌：把本地的推回去（服务端没持久盘，会被部署清空）", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
            localMusicCount: 1366,
        }),
        "push",
    );
});

test("服务端空的、本地也没歌：什么都不做", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
            localMusicCount: 0,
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
            localMusicCount: 0,
        }),
        "import",
    );
});

test("服务端版本号变了：重新导入", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: 20000,
            lastSyncedUpdatedAt: 10000,
            localMusicCount: 100,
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
            localMusicCount: 100,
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
            localMusicCount: 100,
        }),
        "import",
    );
});
