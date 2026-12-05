import assert from "node:assert/strict";
import test from "node:test";
import {
    clampMinutes,
    DEFAULT_MINUTES,
    formatRemaining,
    isExpired,
    isQueueFinished,
    MAX_MINUTES,
    MIN_MINUTES,
    remainingSeconds,
} from "./pure.ts";

test("clampMinutes：正常值原样返回", () => {
    assert.equal(clampMinutes(30), 30);
    assert.equal(clampMinutes(1), 1);
    assert.equal(clampMinutes(600), 600);
});

test("clampMinutes：小数四舍五入", () => {
    assert.equal(clampMinutes(15.4), 15);
    assert.equal(clampMinutes(15.6), 16);
});

test("clampMinutes：越界值钳制", () => {
    assert.equal(clampMinutes(0), MIN_MINUTES);
    assert.equal(clampMinutes(-10), MIN_MINUTES);
    assert.equal(clampMinutes(601), MAX_MINUTES);
    assert.equal(clampMinutes(9999), MAX_MINUTES);
});

test("clampMinutes：非法输入回退默认值", () => {
    assert.equal(clampMinutes(NaN), DEFAULT_MINUTES);
    assert.equal(clampMinutes(Infinity), DEFAULT_MINUTES);
    assert.equal(clampMinutes("abc"), DEFAULT_MINUTES);
    assert.equal(clampMinutes(null), DEFAULT_MINUTES);
    assert.equal(clampMinutes(undefined), DEFAULT_MINUTES);
});

test("clampMinutes：数字字符串可解析", () => {
    assert.equal(clampMinutes("45"), 45);
});

test("isQueueFinished：最后一首为真", () => {
    assert.equal(isQueueFinished(9, 10, "queue-repeat"), true);
    assert.equal(isQueueFinished(0, 1, "queue-repeat"), true);
    assert.equal(isQueueFinished(4, 5, "shuffle"), true);
});

test("isQueueFinished：非最后一首为假", () => {
    assert.equal(isQueueFinished(0, 10, "queue-repeat"), false);
    assert.equal(isQueueFinished(8, 10, "queue-repeat"), false);
    assert.equal(isQueueFinished(3, 5, "shuffle"), false);
});

test("isQueueFinished：Loop 模式恒为假", () => {
    assert.equal(isQueueFinished(9, 10, "loop"), false);
    assert.equal(isQueueFinished(0, 1, "loop"), false);
});

test("isQueueFinished：空队列与非法索引为假", () => {
    assert.equal(isQueueFinished(-1, 10, "queue-repeat"), false);
    assert.equal(isQueueFinished(0, 0, "queue-repeat"), false);
    assert.equal(isQueueFinished(-1, 0, "shuffle"), false);
    assert.equal(isQueueFinished(NaN, 10, "queue-repeat"), false);
    assert.equal(isQueueFinished(0, Infinity, "queue-repeat"), false);
});

test("isExpired：到点与之后为真", () => {
    assert.equal(isExpired(1000, 1000), true);
    assert.equal(isExpired(1000, 2000), true);
});

test("isExpired：未到点为假", () => {
    assert.equal(isExpired(1000, 999), false);
});

test("isExpired：非法时间戳为假", () => {
    assert.equal(isExpired(NaN, 1000), false);
    assert.equal(isExpired(Infinity, 1000), false);
});

test("remainingSeconds：向上取整，最小 0", () => {
    assert.equal(remainingSeconds(10_000, 0), 10);
    assert.equal(remainingSeconds(10_001, 0), 11);
    assert.equal(remainingSeconds(1000, 500), 1);
    assert.equal(remainingSeconds(1000, 1500), 0);
});

test("remainingSeconds：非法截止时间为 0", () => {
    assert.equal(remainingSeconds(NaN, 0), 0);
    assert.equal(remainingSeconds(Infinity, 0), 0);
});

test("formatRemaining：分钟秒", () => {
    assert.equal(formatRemaining(0), "00:00");
    assert.equal(formatRemaining(1), "00:01");
    assert.equal(formatRemaining(59), "00:59");
    assert.equal(formatRemaining(60), "01:00");
    assert.equal(formatRemaining(599), "09:59");
});

test("formatRemaining：小时", () => {
    assert.equal(formatRemaining(3600), "1:00:00");
    assert.equal(formatRemaining(3661), "1:01:01");
    assert.equal(formatRemaining(36000), "10:00:00");
});

test("formatRemaining：非法值归零", () => {
    assert.equal(formatRemaining(-1), "00:00");
    assert.equal(formatRemaining(NaN), "00:00");
    assert.equal(formatRemaining(Infinity), "00:00");
});
