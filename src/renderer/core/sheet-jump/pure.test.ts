import { test } from "node:test";
import assert from "node:assert/strict";
import {
    INITIAL_SHEET_JUMP_POSITION,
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
