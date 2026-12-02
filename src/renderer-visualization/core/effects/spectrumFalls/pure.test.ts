import { test } from "node:test";
import assert from "node:assert/strict";
import {
    advanceFalls,
    createFallsState,
    fallsAge,
    fallsValue,
    FALLS_COLUMNS,
    writeFallsRow,
} from "./pure.ts";

test("缓冲尺寸按行列分配", () => {
    const state = createFallsState(10, 16);
    assert.equal(state.rows, 10);
    assert.equal(state.columns, 16);
    assert.equal(state.buffer.length, 160);
});

test("写入的频谱能被读回来", () => {
    const state = createFallsState(4, 8);
    const profile = new Float32Array(8);
    profile[0] = 1;
    writeFallsRow(state, profile);

    // 第 0 列对应最低频，应当拿到 1
    assert.ok(Math.abs(fallsValue(state, 0, 0) - 1) < 1e-6);
});

test("推进一帧后，新行变旧、新的位置空出来", () => {
    const state = createFallsState(4, 8);
    const profile = new Float32Array(8).fill(0.5);
    writeFallsRow(state, profile);
    assert.ok(fallsValue(state, 0, 0) > 0);

    advanceFalls(state);
    // 刚才那行下移了一格
    assert.ok(fallsValue(state, 1, 0) > 0);
});

test("推进超过行数后，最旧的一行被覆盖", () => {
    const state = createFallsState(3, 8);
    const profile = new Float32Array(8).fill(0.9);
    writeFallsRow(state, profile);
    assert.ok(fallsValue(state, 0, 0) > 0);

    // 往下推一行，内容随之移动
    advanceFalls(state);
    assert.ok(fallsValue(state, 1, 0) > 0, "内容应当下移一行");

    // 再推够一整圈，最旧的那行就被新行覆盖了
    for (let i = 0; i < 3; i++) {
        advanceFalls(state);
        writeFallsRow(state, new Float32Array(8));
    }
    assert.ok(fallsValue(state, 0, 0) === 0, "最旧的一行应当已被覆盖");
});

test("年龄从顶到底递增", () => {
    const state = createFallsState(10, 8);
    assert.ok(fallsAge(state, 0) < fallsAge(state, 5));
    assert.ok(fallsAge(state, 5) < fallsAge(state, 9));
    assert.ok(fallsAge(state, 9) <= 1);
});

test("越界读取返回 0", () => {
    const state = createFallsState(5, 8);
    assert.equal(fallsValue(state, -1, 0), 0);
    assert.equal(fallsValue(state, 99, 0), 0);
});

test("空频谱写出一行零", () => {
    const state = createFallsState(4, 8);
    writeFallsRow(state, new Float32Array(0));
    for (let c = 0; c < 8; c++) {
        assert.equal(fallsValue(state, 0, c), 0);
    }
});

test("默认列数符合设定", () => {
    const state = createFallsState(4);
    assert.equal(state.columns, FALLS_COLUMNS);
});
