import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    callbackId,
    createSubscriptionRegistry,
    disposeSubscriptions,
} from "./pure.ts";

describe("订阅登记表", () => {
    it("登记后计数增加", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        assert.equal(registry.add("SkipToNext", cb), true);
        assert.equal(registry.size, 1);
    });

    it("同一个回调对同一个命令重复登记只留一份", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        registry.add("SkipToNext", cb);
        const added = registry.add("SkipToNext", cb);
        assert.equal(added, false);
        assert.equal(registry.size, 1);
    });

    it("同一个回调注册到不同命令算两条", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        registry.add("SkipToNext", cb);
        registry.add("SkipToPrevious", cb);
        assert.equal(registry.size, 2);
    });

    it("不同回调注册到同一个命令算两条", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        registry.add("SkipToNext", (): void => undefined);
        registry.add("SkipToNext", (): void => undefined);
        assert.equal(registry.size, 2);
    });

    it("解除存在的订阅返回 true", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        registry.add("SkipToNext", cb);
        assert.equal(registry.remove("SkipToNext", cb), true);
        assert.equal(registry.size, 0);
    });

    it("解除不存在的订阅返回 false", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        assert.equal(registry.remove("SkipToNext", (): void => undefined), false);
    });

    it("重复解除同一订阅，第二次返回 false", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        registry.add("SkipToNext", cb);
        registry.remove("SkipToNext", cb);
        assert.equal(registry.remove("SkipToNext", cb), false);
    });

    it("list 按登记顺序返回快照", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        registry.add("A", (): void => undefined);
        registry.add("B", (): void => undefined);
        const list = registry.list();
        assert.deepEqual(
            list.map((it) => it.key),
            ["A", "B"],
        );
    });

    it("clear 后计数归零", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        registry.add("A", (): void => undefined);
        registry.clear();
        assert.equal(registry.size, 0);
    });
});

describe("回调标识", () => {
    it("同一个函数得到同一个 id", () => {
        const cb = (): void => undefined;
        assert.equal(callbackId(cb), callbackId(cb));
    });

    it("不同函数得到不同 id", () => {
        assert.notEqual(
            callbackId((): void => undefined),
            callbackId((): void => undefined),
        );
    });
});

describe("批量拆除", () => {
    it("按逆序逐条解除", () => {
        const order: string[] = [];
        const registry = createSubscriptionRegistry((key) => {
            order.push(key);
        });

        registry.add("A", (): void => undefined);
        registry.add("B", (): void => undefined);
        registry.add("C", (): void => undefined);

        disposeSubscriptions(registry, (key) => {
            order.push(key);
        });

        assert.deepEqual(order, ["C", "B", "A"], "应当逆序解除");
        assert.equal(registry.size, 0, "登记表应被清空");
    });

    it("单条解除失败不影响其余的", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        registry.add("A", (): void => undefined);
        registry.add("B", (): void => undefined);

        const failed = disposeSubscriptions(registry, (key) => {
            if (key === "A") {
                throw new Error("boom");
            }
        });

        assert.equal(failed, 1);
        assert.equal(registry.size, 0, "失败的也要从表里摘掉");
    });

    it("空表拆除不报错", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        assert.equal(disposeSubscriptions(registry, (): void => undefined), 0);
    });

    it("解除后可以重新登记", () => {
        const registry = createSubscriptionRegistry((): void => undefined);
        const cb = (): void => undefined;
        registry.add("A", cb);
        disposeSubscriptions(registry, (): void => undefined);
        assert.equal(registry.add("A", cb), true);
        assert.equal(registry.size, 1);
    });
});
