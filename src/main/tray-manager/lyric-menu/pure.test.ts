import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decideLyricMenuItems, type LyricMenuState } from "./pure.ts";

describe("decideLyricMenuItems", () => {
    it("未开启、未锁定时：显示开启与锁定，目标值均为 true", () => {
        const items = decideLyricMenuItems({ visible: false, locked: false });

        assert.deepEqual(items, [
            {
                labelKey: "main.open_desktop_lyric",
                action: { type: "set-visibility", visible: true },
            },
            {
                labelKey: "main.lock_desktop_lyric",
                action: { type: "set-lock", locked: true },
            },
        ]);
    });

    it("已开启、未锁定时：显示关闭与锁定", () => {
        const items = decideLyricMenuItems({ visible: true, locked: false });

        assert.deepEqual(items, [
            {
                labelKey: "main.close_desktop_lyric",
                action: { type: "set-visibility", visible: false },
            },
            {
                labelKey: "main.lock_desktop_lyric",
                action: { type: "set-lock", locked: true },
            },
        ]);
    });

    it("未开启、已锁定时：显示开启与解锁", () => {
        const items = decideLyricMenuItems({ visible: false, locked: true });

        assert.deepEqual(items, [
            {
                labelKey: "main.open_desktop_lyric",
                action: { type: "set-visibility", visible: true },
            },
            {
                labelKey: "main.unlock_desktop_lyric",
                action: { type: "set-lock", locked: false },
            },
        ]);
    });

    it("已开启、已锁定时：显示关闭与解锁", () => {
        const items = decideLyricMenuItems({ visible: true, locked: true });

        assert.deepEqual(items, [
            {
                labelKey: "main.close_desktop_lyric",
                action: { type: "set-visibility", visible: false },
            },
            {
                labelKey: "main.unlock_desktop_lyric",
                action: { type: "set-lock", locked: false },
            },
        ]);
    });

    it("标签所描述的动作，与点击后写入的目标值始终一致", () => {
        const states: LyricMenuState[] = [
            { visible: false, locked: false },
            { visible: true, locked: false },
            { visible: false, locked: true },
            { visible: true, locked: true },
        ];

        for (const state of states) {
            const [visibilityItem, lockItem] = decideLyricMenuItems(state);

            // 可见性：标签说「关闭」则目标必须是 false，说「开启」则必须是 true
            const visibilityTarget =
                visibilityItem.action.type === "set-visibility"
                    ? visibilityItem.action.visible
                    : undefined;
            assert.equal(
                visibilityTarget,
                visibilityItem.labelKey === "main.close_desktop_lyric" ? false : true,
                `可见性标签与动作不一致：${JSON.stringify(state)}`,
            );
            assert.notEqual(visibilityTarget, state.visible);

            // 锁定：标签说「解锁」则目标必须是 false，说「锁定」则必须是 true
            const lockTarget =
                lockItem.action.type === "set-lock" ? lockItem.action.locked : undefined;
            assert.equal(
                lockTarget,
                lockItem.labelKey === "main.unlock_desktop_lyric" ? false : true,
                `锁定标签与动作不一致：${JSON.stringify(state)}`,
            );
            assert.notEqual(lockTarget, state.locked);
        }
    });

    it("配置里的 undefined / null 一律按未开启、未锁定处理", () => {
        const items = decideLyricMenuItems({
            visible: !!undefined,
            locked: !!null,
        });

        assert.deepEqual(items, decideLyricMenuItems({ visible: false, locked: false }));
    });
});
