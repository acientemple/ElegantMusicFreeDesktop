import { test } from "node:test";
import assert from "node:assert/strict";
import {
    parseThemeColor,
    shiftHue,
    withAlpha,
    withHueAlpha,
} from "./color.ts";

test("withAlpha 给 hex 加透明度", () => {
    assert.equal(withAlpha("#ff8800", 0.5), "rgba(255, 136, 0, 0.5)");
    assert.equal(withAlpha("#f80", 0.25), "rgba(255, 136, 0, 0.25)");
});

test("withAlpha 给 rgb() 加透明度", () => {
    assert.equal(withAlpha("rgb(1, 2, 3)", 0.5), "rgba(1, 2, 3, 0.5)");
});

test("withAlpha 遇到解析不了的颜色原样返回", () => {
    assert.equal(withAlpha("hsl(0, 100%, 50%)", 0.5), "hsl(0, 100%, 50%)");
    assert.equal(withAlpha("", 0.5), "");
});

test("withHueAlpha 把 hsl 转成 hsla", () => {
    assert.equal(
        withHueAlpha("hsl(10, 20%, 30%)", 0.4),
        "hsla(10, 20%, 30%, 0.4)",
    );
});

test("withHueAlpha 遇到 hex 回落到 withAlpha", () => {
    assert.equal(withHueAlpha("#00ff00", 0.5), "rgba(0, 255, 0, 0.5)");
});

/**
 * 非有限透明度必须被夹住。
 *
 * canvas 的 fillStyle 拿到 `rgba(0,0,0,NaN)` 会**静默忽略赋值**，
 * 保留上一次的填充色 —— 画面变成一整片同色且不报错。
 * 这条防线是全局的：任何效果算出 NaN 透明度都不会再毁掉整个画面。
 */
test("withAlpha 把非有限透明度夹成 0，不产出 NaN 颜色", () => {
    for (const value of [NaN, Infinity, -Infinity, undefined, null]) {
        const result = withAlpha("#ff0000", value as number);
        assert.ok(
            !/NaN|Infinity|undefined|null/.test(result),
            `透明度 ${String(value)} 产出了非法颜色：${result}`,
        );
        assert.equal(result, "rgba(255, 0, 0, 0)");
    }
});

test("withAlpha 把越界透明度夹到 [0, 1]", () => {
    assert.equal(withAlpha("#ff0000", 2), "rgba(255, 0, 0, 1)");
    assert.equal(withAlpha("#ff0000", -0.5), "rgba(255, 0, 0, 0)");
});

test("withHueAlpha 把非有限透明度夹成 0", () => {
    for (const value of [NaN, Infinity, -Infinity]) {
        const result = withHueAlpha("hsl(0, 100%, 50%)", value as number);
        assert.ok(
            !/NaN|Infinity/.test(result),
            `透明度 ${String(value)} 产出了非法颜色：${result}`,
        );
    }
});

test("parseThemeColor 解析 hex", () => {
    assert.deepEqual(parseThemeColor("#ff8800"), [255, 136, 0]);
    assert.deepEqual(parseThemeColor("#f80"), [255, 136, 0]);
    assert.equal(parseThemeColor("hsl(0,100%,50%)"), null);
    assert.equal(parseThemeColor(""), null);
});

test("shiftHue 产出合法的 hsl", () => {
    const result = shiftHue("#ff8800", 120);
    assert.ok(/^hsl\(\d+\.?\d*, \d+\.?\d+%, \d+\.?\d+%\)$/.test(result), result);
});

test("shiftHue 遇到解析不了的颜色原样返回", () => {
    assert.equal(shiftHue("hsl(0, 100%, 50%)", 120), "hsl(0, 100%, 50%)");
});
