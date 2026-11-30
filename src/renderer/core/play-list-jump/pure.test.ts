import { test } from "node:test";
import assert from "node:assert/strict";
import {
    INITIAL_JUMP_POSITION,
    isDragBeyondThreshold,
    nextJumpPosition,
} from "./pure.ts";

test("开头与结尾交替", () => {
    let position = nextJumpPosition("head");
    assert.equal(position, "tail");
    position = nextJumpPosition(position);
    assert.equal(position, "head");
});

test("第一次点击跳到开头", () => {
    assert.equal(nextJumpPosition(INITIAL_JUMP_POSITION), "head");
});

test("位移小于阈值算点击", () => {
    assert.equal(isDragBeyondThreshold(3, 0, 4), false);
    assert.equal(isDragBeyondThreshold(0, -3, 4), false);
});

test("位移达到阈值算拖动", () => {
    assert.equal(isDragBeyondThreshold(4, 0, 4), true);
    assert.equal(isDragBeyondThreshold(0, -5, 4), true);
});
