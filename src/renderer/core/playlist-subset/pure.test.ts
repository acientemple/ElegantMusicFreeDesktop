import assert from "node:assert/strict";
import test from "node:test";
import {
    buildSubset,
    clampSubsetSize,
    DEFAULT_SUBSET_SIZE,
    MAX_SUBSET_SIZE,
    MIN_SUBSET_SIZE,
    pickByArtist,
    shuffleWithRandom,
    type ISubsetItem,
} from "./pure.ts";

/** 确定性随机源：LCG，保证同一 seed 结果可复现 */
function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

interface ITrack extends ISubsetItem {
    id: number;
    artist?: string;
}

function makeTracks(artists: string[]): ITrack[] {
    return artists.map((artist, id) => ({ id, artist }));
}

// ───────────────────────── clampSubsetSize ─────────────────────────

test("clampSubsetSize：正常值原样返回", () => {
    assert.equal(clampSubsetSize(20), 20);
    assert.equal(clampSubsetSize(1), 1);
    assert.equal(clampSubsetSize(999), 999);
});

test("clampSubsetSize：小数四舍五入", () => {
    assert.equal(clampSubsetSize(15.4), 15);
    assert.equal(clampSubsetSize(15.6), 16);
});

test("clampSubsetSize：越界值钳制到边界", () => {
    assert.equal(clampSubsetSize(0), MIN_SUBSET_SIZE);
    assert.equal(clampSubsetSize(-10), MIN_SUBSET_SIZE);
    assert.equal(clampSubsetSize(1000), MAX_SUBSET_SIZE);
    assert.equal(clampSubsetSize(999999), MAX_SUBSET_SIZE);
});

test("clampSubsetSize：null/undefined/空串回退默认，而非被 Number() 变成 0", () => {
    assert.equal(clampSubsetSize(null), DEFAULT_SUBSET_SIZE);
    assert.equal(clampSubsetSize(undefined), DEFAULT_SUBSET_SIZE);
    assert.equal(clampSubsetSize(""), DEFAULT_SUBSET_SIZE);
});

test("clampSubsetSize：NaN/Infinity/非数字字符串回退默认", () => {
    assert.equal(clampSubsetSize(NaN), DEFAULT_SUBSET_SIZE);
    assert.equal(clampSubsetSize(Infinity), DEFAULT_SUBSET_SIZE);
    assert.equal(clampSubsetSize(-Infinity), DEFAULT_SUBSET_SIZE);
    assert.equal(clampSubsetSize("abc"), DEFAULT_SUBSET_SIZE);
});

test("clampSubsetSize：数字字符串按数值处理", () => {
    assert.equal(clampSubsetSize("50"), 50);
    assert.equal(clampSubsetSize("3.7"), 4);
});

// ─────────────────────── shuffleWithRandom ────────────────────────

test("shuffleWithRandom：不修改入参数组", () => {
    const items = [1, 2, 3, 4, 5];
    const snapshot = items.slice();
    shuffleWithRandom(items, seededRandom(42));
    assert.deepEqual(items, snapshot);
});

test("shuffleWithRandom：长度与元素集合不变", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = shuffleWithRandom(items, seededRandom(7));
    assert.equal(result.length, items.length);
    assert.deepEqual(result.slice().sort(), items.slice().sort());
    assert.notEqual(result, items);
});

test("shuffleWithRandom：同一 seed 结果可复现", () => {
    const items = makeTracks(["a", "b", "c", "d", "e", "f"]);
    const first = shuffleWithRandom(items, seededRandom(123));
    const second = shuffleWithRandom(items, seededRandom(123));
    assert.deepEqual(first, second);
});

test("shuffleWithRandom：random 返回越界值 / NaN 时不产生越界下标", () => {
    const items = [1, 2, 3, 4];
    // 恒返回 1（标准 Fisher–Yates 的非法上界）与 NaN
    assert.equal(shuffleWithRandom(items, () => 1).length, 4);
    assert.equal(shuffleWithRandom(items, () => NaN).length, 4);
    assert.deepEqual(
        shuffleWithRandom(items, () => NaN).slice().sort(),
        [1, 2, 3, 4],
    );
});

// ───────────────────────── pickByArtist ────────────────────────────

test("pickByArtist：K 小于歌手数时，选中的 K 首来自 K 个不同歌手", () => {
    const items = makeTracks(["A", "B", "C", "D", "E"]);
    const result = pickByArtist(items, 3, seededRandom(1));
    assert.equal(result.length, 3);
    const artists = new Set(result.map((it) => it.artist));
    assert.equal(artists.size, 3);
});

test("pickByArtist：歌手数不足时轮转取第二首，仍不重复", () => {
    // 2 个歌手各 3 首，取 5 首 → 需要进入第 3 轮
    const items = makeTracks(["A", "B", "A", "B", "A", "B"]);
    const result = pickByArtist(items, 5, seededRandom(9));
    assert.equal(result.length, 5);
    assert.equal(new Set(result.map((it) => it.id)).size, 5);
    assert.equal(new Set(result.map((it) => it.artist)).size, 2);
});

test("pickByArtist：limit 超过总数时返回全部，不多补", () => {
    const items = makeTracks(["A", "B", "A"]);
    const result = pickByArtist(items, 999, seededRandom(3));
    assert.equal(result.length, 3);
    assert.equal(new Set(result.map((it) => it.id)).size, 3);
});

test("pickByArtist：空列表 / limit<=0 返回空", () => {
    assert.deepEqual(pickByArtist([], 5, seededRandom(1)), []);
    assert.deepEqual(
        pickByArtist(makeTracks(["A"]), 0, seededRandom(1)),
        [],
    );
});

test("pickByArtist：歌手名大小写与空白归一，未知歌手归为同一组", () => {
    const items = makeTracks(["Artist", " artist ", "ARTIST", "", "  "]);
    const result = pickByArtist(items, 2, seededRandom(5));
    assert.equal(result.length, 2);
    // 归一后只有 2 组（Artist 组 + 未知组），轮转第一轮各取 1 首，
    // 故两首必分属不同归一 key —— 真正验证归一逻辑，而非恒真断言
    const normalized = result.map(
        (it) => (it.artist ?? "").trim().toLocaleLowerCase() || "__unknown__",
    );
    assert.equal(new Set(normalized).size, 2);
});

// ───────────────────────── buildSubset ─────────────────────────────

test("buildSubset random：返回不超过 size 的不重复子集，且保持原引用", () => {
    const items = makeTracks(Array.from({ length: 30 }, (_, i) => "A" + i));
    const result = buildSubset(items, {
        strategy: "random",
        size: 10,
        random: seededRandom(11),
    });
    assert.equal(result.length, 10);
    assert.equal(new Set(result.map((it) => it.id)).size, 10);
    for (const item of result) {
        assert.equal(items.includes(item), true);
    }
});

test("buildSubset byArtist：覆盖多歌手", () => {
    const items = makeTracks(Array.from({ length: 20 }, (_, i) => "Artist" + i));
    const result = buildSubset(items, {
        strategy: "byArtist",
        size: 8,
        random: seededRandom(13),
    });
    assert.equal(result.length, 8);
    assert.equal(new Set(result.map((it) => it.artist)).size, 8);
});

test("buildSubset favorite：只从收藏条目中抽取", () => {
    const items = makeTracks(["a", "b", "c", "d"]);
    const favIds = new Set([1, 3]);
    const result = buildSubset(items, {
        strategy: "favorite",
        size: 10,
        isFavorite: (it) => favIds.has(it.id),
        random: seededRandom(17),
    });
    assert.equal(result.length, 2);
    assert.deepEqual(result.map((it) => it.id).sort(), [1, 3]);
});

test("buildSubset favorite：未提供 isFavorite 时返回空，不退化成全量", () => {
    const items = makeTracks(["a", "b", "c"]);
    assert.deepEqual(
        buildSubset(items, {
            strategy: "favorite",
            size: 10,
            random: seededRandom(1),
        }),
        [],
    );
});

test("buildSubset favorite：无收藏歌曲时返回空", () => {
    const items = makeTracks(["a", "b"]);
    assert.deepEqual(
        buildSubset(items, {
            strategy: "favorite",
            size: 10,
            isFavorite: () => false,
            random: seededRandom(1),
        }),
        [],
    );
});

test("buildSubset：size 经钳制生效（0 视作 1，超大视作 999）", () => {
    const items = makeTracks(Array.from({ length: 5 }, (_, i) => "A" + i));
    assert.equal(
        buildSubset(items, {
            strategy: "random",
            size: 0,
            random: seededRandom(1),
        }).length,
        1,
    );
    assert.equal(
        buildSubset(items, {
            strategy: "random",
            size: 100000,
            random: seededRandom(1),
        }).length,
        5,
    );
});

test("buildSubset：空列表与未知策略", () => {
    assert.deepEqual(
        buildSubset([], {
            strategy: "random",
            size: 20,
            random: seededRandom(1),
        }),
        [],
    );
    // 未知策略一律退化为纯随机，不抛异常
    assert.equal(
        buildSubset(makeTracks(["a", "b", "c"]), {
            strategy: "unknown" as never,
            size: 2,
            random: seededRandom(1),
        }).length,
        2,
    );
});

test("buildSubset byArtist：artistOf 真的影响分组，且结果保持原对象引用", () => {
    const items = makeTracks(["A", "A", "B", "B"]);
    // 恒 0 随机源让洗牌完全可预测，两种分组方式会产出不同的前两首
    const fixed = () => 0;
    const without = buildSubset(items, {
        strategy: "byArtist",
        size: 2,
        random: fixed,
    });
    const withArtistOf = buildSubset(items, {
        strategy: "byArtist",
        size: 2,
        artistOf: () => "all-same-group",
        random: fixed,
    });
    assert.notDeepEqual(
        withArtistOf.map((it) => it.id),
        without.map((it) => it.id),
    );
    for (const item of withArtistOf) {
        assert.equal(items.includes(item), true);
    }
});

test("buildSubset：同一 seed 下三种策略结果均可复现", () => {
    const items = makeTracks(Array.from({ length: 12 }, (_, i) => "A" + i));
    const isFavorite = (it: ITrack) => it.id % 2 === 0;

    for (const strategy of ["random", "byArtist"] as const) {
        const a = buildSubset(items, {
            strategy,
            size: 5,
            random: seededRandom(23),
        });
        const b = buildSubset(items, {
            strategy,
            size: 5,
            random: seededRandom(23),
        });
        assert.deepEqual(a, b);
    }

    const fa = buildSubset(items, {
        strategy: "favorite",
        size: 5,
        isFavorite,
        random: seededRandom(23),
    });
    const fb = buildSubset(items, {
        strategy: "favorite",
        size: 5,
        isFavorite,
        random: seededRandom(23),
    });
    assert.deepEqual(fa, fb);
});
