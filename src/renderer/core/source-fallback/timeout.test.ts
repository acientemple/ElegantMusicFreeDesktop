import assert from "node:assert/strict";
import test from "node:test";
import { withHardTimeout } from "./timeout.ts";

test("硬超时放行永不完成的插件调用", async () => {
    const result = await withHardTimeout(new Promise(() => {}), 20);
    assert.equal(result, null);
});

test("硬超时保留及时返回的结果", async () => {
    const result = await withHardTimeout(Promise.resolve("ok"), 100);
    assert.equal(result, "ok");
});

test("非正数超时不会启动插件等待", async () => {
    assert.equal(await withHardTimeout(Promise.resolve("late"), 0), null);
});
