import { test } from "node:test";
import assert from "node:assert/strict";
import { decideSyncAction } from "./pure.ts";

/** 桌面端不在线、本地有歌单（网页版可以补推的场景） */
const offlineWithLocal = {
    desktopOnline: false,
    localHasData: true,
};

test("服务端是空的：桌面端在线就等它补推", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
            desktopOnline: true,
            localHasData: true,
        }),
        "none",
    );
});

test("服务端是空的、本地也没东西：什么都不做", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
            desktopOnline: false,
            localHasData: false,
        }),
        "none",
    );
});

test("服务端是空的、桌面端不在线：网页版把本地推回去", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: null,
            ...offlineWithLocal,
        }),
        "push",
    );
});

test("服务端空、但本地同步过：桌面端不在线时也照样补推（服务端被清掉了）", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: true,
            serverUpdatedAt: null,
            lastSyncedUpdatedAt: 10000,
            ...offlineWithLocal,
        }),
        "push",
    );
});

test("从没同步过、服务端有东西：导入", () => {
    assert.equal(
        decideSyncAction({
            serverEmpty: false,
            serverUpdatedAt: 12345,
            lastSyncedUpdatedAt: null,
            ...offlineWithLocal,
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
            ...offlineWithLocal,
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
            ...offlineWithLocal,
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
            ...offlineWithLocal,
        }),
        "import",
    );
});

test("服务端不空的时候，网页版永远不写服务端", () => {
    for (const lastSyncedUpdatedAt of [null, 10000]) {
        assert.equal(
            decideSyncAction({
                serverEmpty: false,
                serverUpdatedAt: 20000,
                lastSyncedUpdatedAt,
                desktopOnline: false,
                localHasData: true,
            }),
            "import",
        );
    }
});
