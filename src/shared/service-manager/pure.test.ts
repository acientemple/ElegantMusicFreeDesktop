import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    canStopService,
    INITIAL_RETRY_DELAY,
    MAX_RETRY_DELAY,
    nextRetryDelay,
    portToHost,
    shouldRestartService,
} from "./pure.ts";

describe("重试退避", () => {
    it("按指数增长", () => {
        assert.equal(nextRetryDelay(6000), 12000);
        assert.equal(nextRetryDelay(12000), 24000);
        assert.equal(nextRetryDelay(24000), 48000);
    });

    it("到上限后封顶", () => {
        assert.equal(nextRetryDelay(MAX_RETRY_DELAY), MAX_RETRY_DELAY);
        assert.equal(nextRetryDelay(200000), MAX_RETRY_DELAY);
        assert.equal(nextRetryDelay(299999), MAX_RETRY_DELAY);
    });

    it("非法值回到初始值", () => {
        assert.equal(nextRetryDelay(0), INITIAL_RETRY_DELAY);
        assert.equal(nextRetryDelay(-1), INITIAL_RETRY_DELAY);
        assert.equal(nextRetryDelay(NaN), INITIAL_RETRY_DELAY);
        assert.equal(nextRetryDelay(Infinity), INITIAL_RETRY_DELAY);
    });

    it("上限可自定义", () => {
        assert.equal(nextRetryDelay(100, 1000), 200);
        assert.equal(nextRetryDelay(1000, 1000), 1000);
    });

    it("不会超过上限", () => {
        let delay = INITIAL_RETRY_DELAY;
        for (let i = 0; i < 30; i++) {
            delay = nextRetryDelay(delay);
            assert.ok(delay <= MAX_RETRY_DELAY, `第 ${i} 次：${delay}`);
        }
    });
});

describe("是否该重启服务", () => {
    it("正常运行中且没有排队重启 → 该重启", () => {
        assert.equal(shouldRestartService(true, false), true);
    });

    it("已经排了重启 → 不再排（避免叠加）", () => {
        assert.equal(shouldRestartService(true, true), false);
    });

    it("主动 stop 的 → 不重启", () => {
        assert.equal(shouldRestartService(false, false), false);
        assert.equal(shouldRestartService(false, true), false);
    });
});

describe("端口转 host", () => {
    it("正常端口", () => {
        assert.equal(portToHost(8080), "http://127.0.0.1:8080");
    });

    it("主机名可自定义", () => {
        assert.equal(portToHost(8080, "localhost"), "http://localhost:8080");
    });

    it("非法端口返回 null", () => {
        assert.equal(portToHost(0), null);
        assert.equal(portToHost(-1), null);
        assert.equal(portToHost(70000), null);
        assert.equal(portToHost(NaN), null);
    });
});

describe("能否安全停止服务", () => {
    it("进程存在且未 kill → 可以停", () => {
        assert.equal(canStopService(true, false), true);
    });

    it("进程不存在 → 无需操作", () => {
        assert.equal(canStopService(false, false), false);
    });

    it("进程已 kill → 无需再操作", () => {
        assert.equal(canStopService(true, true), false);
    });
});
