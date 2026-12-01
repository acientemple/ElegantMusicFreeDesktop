import { test } from "node:test";
import assert from "node:assert/strict";
import {
    INITIAL_SHEET_JUMP_POSITION,
    decideSheetJump,
    isDoubleClick,
    isDragBeyondThreshold,
    nextJumpPosition,
} from "./pure.ts";

test("开头与结尾交替", () => {
    let position = nextJumpPosition("head");
    assert.equal(position, "tail");
    position = nextJumpPosition(position);
    assert.equal(position, "head");
});

test("第一次双击跳到开头", () => {
    assert.equal(nextJumpPosition(INITIAL_SHEET_JUMP_POSITION), "head");
});

test("位移小于阈值算点击", () => {
    assert.equal(isDragBeyondThreshold(3, 0, 4), false);
    assert.equal(isDragBeyondThreshold(0, -3, 4), false);
});

test("位移达到阈值算拖动", () => {
    assert.equal(isDragBeyondThreshold(4, 0, 4), true);
    assert.equal(isDragBeyondThreshold(0, -5, 4), true);
});

test("间隔内、位置相近的两次点击算双击", () => {
    assert.equal(
        isDoubleClick(
            { time: 1000, x: 100, y: 100 },
            { time: 1300, x: 103, y: 102 },
            500,
            8,
        ),
        true,
    );
});

test("间隔太长的两次点击不算双击", () => {
    assert.equal(
        isDoubleClick(
            { time: 1000, x: 100, y: 100 },
            { time: 2000, x: 100, y: 100 },
            500,
            8,
        ),
        false,
    );
});

test("位置差太远的两次点击不算双击", () => {
    assert.equal(
        isDoubleClick(
            { time: 1000, x: 100, y: 100 },
            { time: 1100, x: 400, y: 100 },
            500,
            8,
        ),
        false,
    );
});

test("跳到开头：不用等分页，直接滚到第一行", () => {
    for (const state of ["loading", "partial", "complete"] as const) {
        const decision = decideSheetJump("head", state, 100);
        assert.equal(decision.shouldLoadMore, false);
        assert.equal(decision.targetIndex, 0);
    }
});

test("跳到结尾且还有页没加载完：先补加载，别急着滚", () => {
    const decision = decideSheetJump("tail", "partial", 30);
    assert.equal(decision.shouldLoadMore, true);
    assert.equal(decision.targetIndex, null);
});

test("跳到结尾但正在加载：等加载完再滚", () => {
    const decision = decideSheetJump("tail", "loading", 30);
    assert.equal(decision.shouldLoadMore, false);
    assert.equal(decision.targetIndex, null);
});

test("跳到结尾且已全部加载：滚到最后一行", () => {
    const decision = decideSheetJump("tail", "complete", 836);
    assert.equal(decision.shouldLoadMore, false);
    assert.equal(decision.targetIndex, 835);
});

test("空列表跳到结尾：落在第一行而不是负数", () => {
    const decision = decideSheetJump("tail", "complete", 0);
    assert.equal(decision.targetIndex, 0);
});

