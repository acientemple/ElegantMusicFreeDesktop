import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    clampWindowSize,
    isRectInside,
    isSameSize,
    isValidPosition,
    normalizeWindowPosition,
} from "./pure.ts";

/** 1920x1080 的主屏，起点在原点 */
const SCREEN = { x: 0, y: 0, width: 1920, height: 1080 };
/** 窗口 800x600 */
const WIN = { width: 800, height: 600 };

describe("窗口是否在显示区域内", () => {
    it("完全在屏幕内", () => {
        assert.equal(
            isRectInside({ x: 100, y: 100, width: 800, height: 600 }, SCREEN),
            true,
        );
    });

    it("右边超出", () => {
        assert.equal(
            isRectInside({ x: 1800, y: 100, width: 800, height: 600 }, SCREEN),
            false,
        );
    });

    it("负坐标超出", () => {
        assert.equal(
            isRectInside({ x: -50, y: -50, width: 800, height: 600 }, SCREEN),
            false,
        );
    });

    it("刚好贴边算在内", () => {
        assert.equal(
            isRectInside({ x: 1120, y: 480, width: 800, height: 600 }, SCREEN),
            true,
        );
    });
});

describe("窗口位置归一化", () => {
    it("位置正常时不动", () => {
        const r = normalizeWindowPosition({ x: 100, y: 100 }, WIN, SCREEN);
        assert.equal(r.changed, false);
        assert.deepEqual(r.position, { x: 100, y: 100 });
    });

    it("右边超出屏幕 → 往左挪", () => {
        const r = normalizeWindowPosition({ x: 1800, y: 100 }, WIN, SCREEN);
        assert.equal(r.changed, true);
        assert.equal(r.position.x, 1120);
    });

    it("左边超出屏幕 → 挪到屏幕左边缘", () => {
        const r = normalizeWindowPosition({ x: -300, y: 100 }, WIN, SCREEN);
        assert.equal(r.changed, true);
        assert.equal(r.position.x, 0);
    });

    it("下边超出屏幕 → 往上挪", () => {
        const r = normalizeWindowPosition({ x: 100, y: 900 }, WIN, SCREEN);
        assert.equal(r.changed, true);
        assert.equal(r.position.y, 480);
    });

    it("上边超出屏幕 → 挪到屏幕上边缘", () => {
        const r = normalizeWindowPosition({ x: 100, y: -200 }, WIN, SCREEN);
        assert.equal(r.changed, true);
        assert.equal(r.position.y, 0);
    });

    it("完全在屏幕外 → 被拉回屏幕内", () => {
        const r = normalizeWindowPosition({ x: 5000, y: 5000 }, WIN, SCREEN);
        assert.equal(r.changed, true);
        assert.ok(isRectInside({ ...r.position, ...WIN }, SCREEN));
    });

    it("归一化后一定在屏幕内", () => {
        const positions = [
            { x: -2000, y: -2000 },
            { x: 5000, y: 5000 },
            { x: 0, y: 0 },
            { x: 1919, y: 1079 },
            { x: -1, y: 1079 },
        ];
        for (const p of positions) {
            const r = normalizeWindowPosition(p, WIN, SCREEN);
            assert.ok(
                isRectInside({ ...r.position, ...WIN }, SCREEN),
                `位置 ${JSON.stringify(p)} 归一化后仍在屏外：${JSON.stringify(r.position)}`,
            );
        }
    });

    it("窗口比屏幕还大时也不会整块消失", () => {
        const bigWin = { width: 3000, height: 2000 };
        const r = normalizeWindowPosition({ x: 0, y: 0 }, bigWin, SCREEN);
        assert.equal(r.changed, true);
        // 左上角必须落在屏幕内
        assert.ok(r.position.x >= SCREEN.x);
        assert.ok(r.position.y >= SCREEN.y);
        assert.ok(r.position.x < SCREEN.x + SCREEN.width);
        assert.ok(r.position.y < SCREEN.y + SCREEN.height);
    });

    it("非零原点的显示区域也能正确处理", () => {
        // 第二块屏在主屏右边：x 从 1920 开始
        const second = { x: 1920, y: 0, width: 1920, height: 1080 };
        const r = normalizeWindowPosition({ x: 3600, y: 100 }, WIN, second);
        assert.equal(r.changed, true);
        assert.equal(r.position.x, 1920 + 1920 - 800);
    });
});

describe("窗口尺寸钳制", () => {
    it("正常尺寸不变", () => {
        assert.deepEqual(clampWindowSize({ width: 800, height: 600 }, SCREEN), {
            width: 800,
            height: 600,
        });
    });

    it("超过屏幕的尺寸被压到屏幕大小", () => {
        assert.deepEqual(clampWindowSize({ width: 3000, height: 2000 }, SCREEN), {
            width: 1920,
            height: 1080,
        });
    });

    it("零或负尺寸被抬到 1", () => {
        assert.deepEqual(clampWindowSize({ width: 0, height: -5 }, SCREEN), {
            width: 1,
            height: 1,
        });
    });
});

describe("尺寸比较", () => {
    it("完全相同", () => {
        assert.equal(
            isSameSize({ width: 800, height: 600 }, { width: 800, height: 600 }),
            true,
        );
    });

    it("不同", () => {
        assert.equal(
            isSameSize({ width: 800, height: 600 }, { width: 801, height: 600 }),
            false,
        );
    });

    it("容差内算相同", () => {
        assert.equal(
            isSameSize(
                { width: 800, height: 600 },
                { width: 802, height: 600 },
                2,
            ),
            true,
        );
    });
});

describe("位置有效性", () => {
    it("正常位置有效", () => {
        assert.equal(isValidPosition({ x: 10, y: 20 }), true);
        assert.equal(isValidPosition({ x: -10, y: -20 }), true);
    });

    it("脏数据无效", () => {
        assert.equal(isValidPosition({ x: NaN, y: 0 }), false);
        assert.equal(isValidPosition({ x: 0, y: Infinity }), false);
        assert.equal(isValidPosition({ x: "0", y: 0 }), false);
        assert.equal(isValidPosition(null), false);
        assert.equal(isValidPosition(undefined), false);
    });
});
