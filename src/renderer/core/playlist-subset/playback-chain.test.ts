/**
 * 「随机子集」下拉菜单点击后的播放链路 —— 真实服务层行为单测。
 *
 * 背景（见 docs/superpowers/specs/2026-12-05-playlist-subset-design.md）：
 *   P1-3 上线时只做了静态验收（8 项）与打包产物核对，
 *   ContextMenu 点击后的**实际播放链路**不在 CDP 冒烟覆盖范围，
 *   日志里明确留了「需人工确认三种策略各点一次」。
 *
 * 这里用 Node 22 module.registerHooks 把外围依赖（配置 / 收藏 / 播放器 /
 * 元数据 / 来源标记）换成可观测 stub，**直接 import 真实的
 * `playlist-subset/index.ts` 与真实的 `pure.ts`**，模拟三次菜单点击：
 *
 *   菜单项 onClick → run(strategy) → playSubset(source, sheet, strategy)
 *     → buildSubset（真实抽样） → markMusicOriginSheet → playMusicWithReplaceQueue
 *
 * 断言队列长度、元素引用、收藏过滤、来源标记、空结果不清队列，
 * 并静态核对 UI 里三个菜单项各绑定了哪个策略。不改一行生产代码。
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import * as nodeModule from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const registerHooks = (nodeModule as any).registerHooks as (hooks: any) => void;
const srcRoot = path.resolve(process.cwd(), "src");
const subsetDir = path.join(srcRoot, "renderer", "core", "playlist-subset");

/** 可观测的外围环境 */
const env = {
    config: {} as Record<string, unknown>,
    favorites: new Set<number>(),
    queueCalls: [] as unknown[][],
    markCalls: [] as { sheetId: string; items: unknown[] }[],
    metaCalls: 0,
};

const configStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export default { getConfig(k) { return globalThis.__subsetEnv.config[k]; } };",
    );
const musicSheetStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export default { frontend: { isFavoriteMusic(i) { return globalThis.__subsetEnv.favorites.has(i.id); } } };",
    );
const trackPlayerStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export default { playMusicWithReplaceQueue(list) { globalThis.__subsetEnv.queueCalls.push(list); } };",
    );
const musicMetaStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export function applyMusicMeta(i) { globalThis.__subsetEnv.metaCalls++; return i; } " +
            "export function useMusicMeta() { return {}; }",
    );
const musicLocateStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export function getTrackableSheetId() { return 'sheet-1'; } " +
            "export function markMusicOriginSheet(id, items) { " +
            "  globalThis.__subsetEnv.markCalls.push({ sheetId: id, items }); } " +
            "export function requestLocateMusic() {} export function clearLocateTarget() {}",
    );

const specMocks = new Map<string, string>([
    ["@shared/app-config/renderer", configStub],
    ["@/renderer/core/music-sheet", musicSheetStub],
    ["@renderer/core/track-player", trackPlayerStub],
    ["@/renderer/core/music-meta", musicMetaStub],
    ["@renderer/core/music-locate", musicLocateStub],
]);

registerHooks({
    resolve(specifier: string, context: any, nextResolve: any) {
        if (specMocks.has(specifier)) {
            return { url: specMocks.get(specifier), shortCircuit: true };
        }
        // 相对导入（./pure）在 ESM 下不自动补扩展名
        if (specifier.startsWith(".") && context.parentURL) {
            const parent = fileURLToPath(context.parentURL);
            const base = path.resolve(path.dirname(parent), specifier);
            for (const suffix of [".ts", ".tsx", ".js", "/index.ts"]) {
                if (fs.existsSync(base + suffix)) {
                    return {
                        url: pathToFileURL(base + suffix).href,
                        shortCircuit: true,
                    };
                }
            }
        }
        return nextResolve(specifier, context);
    },
});

(globalThis as any).__subsetEnv = env;

interface ITrack {
    id: number;
    artist: string;
}
interface IPlaySubset {
    (list: ITrack[], sheet: unknown, strategy: string): number;
}

let playSubset: IPlaySubset;

before(async () => {
    const mod = await import(pathToFileURL(path.join(subsetDir, "index.ts")).href);
    playSubset = mod.playSubset as IPlaySubset;
});

/** 确定性随机源，替换 playSubset 内部写死的 Math.random */
function withSeededRandom<T>(seed: number, run: () => T): T {
    const real = Math.random;
    let state = seed >>> 0;
    Math.random = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
    try {
        return run();
    } finally {
        Math.random = real;
    }
}

function makeTracks(spec: Array<[number, string]>): ITrack[] {
    return spec.map(([id, artist]) => ({ id, artist }));
}

function reset() {
    env.config = {};
    env.favorites = new Set<number>();
    env.queueCalls = [];
    env.markCalls = [];
    env.metaCalls = 0;
}

const sheet = { id: "sheet-1" };

/** 模拟一次下拉菜单点击：onClick → run(strategy) → playSubset */
function clickMenuItem(strategy: string, source: ITrack[], size?: number): number {
    if (size !== undefined) {
        env.config["playMusic.randomSubsetSize"] = size;
    }
    return withSeededRandom(42, () => playSubset(source, sheet, strategy));
}

/* ------------------------------------------------------------------ *
 * A. 三种策略点击后都真的替换了播放队列
 * ------------------------------------------------------------------ */

describe("下拉菜单三种策略 → 播放链路（真实服务层）", () => {
    it("random：队列长度 = min(K, N)，元素保持原引用", () => {
        reset();
        const source = makeTracks(
            Array.from({ length: 30 }, (_, i): [number, string] => [i, `歌手${i % 5}`]),
        );
        const count = clickMenuItem("random", source, 12);
        assert.equal(count, 12);
        assert.equal(env.queueCalls.length, 1, "应恰好调用一次替换队列");
        const queue = env.queueCalls[0] as ITrack[];
        assert.equal(queue.length, 12);
        for (const item of queue) {
            assert.ok(
                source.some((s) => s === item),
                "队列元素必须是原列表里的同一个引用",
            );
        }
        assert.equal(new Set(queue).size, 12, "不应重复抽到同一首");
    });

    it("byArtist：覆盖尽量多不同歌手", () => {
        reset();
        // 3 个歌手各 4 首，K=3 → 轮转应覆盖 3 个不同歌手
        const source = makeTracks(
            Array.from({ length: 12 }, (_, i): [number, string] => [i, `A${i % 3}`]),
        );
        const count = clickMenuItem("byArtist", source, 3);
        assert.equal(count, 3);
        const queue = env.queueCalls[0] as ITrack[];
        assert.equal(new Set(queue.map((i) => i.artist)).size, 3);
    });

    it("favorite：只从收藏集合里抽，收藏为空则不播放", () => {
        reset();
        const source = makeTracks(
            Array.from({ length: 10 }, (_, i): [number, string] => [i, `S${i}`]),
        );
        env.favorites = new Set([1, 3, 5, 7, 9]);
        const count = clickMenuItem("favorite", source, 3);
        assert.equal(count, 3);
        const queue = env.queueCalls[0] as ITrack[];
        assert.equal(queue.length, 3);
        for (const item of queue) {
            assert.ok(env.favorites.has(item.id), "非收藏歌曲不应进队列");
        }

        // 收藏为空：返回 0，且不清空用户当前队列
        reset();
        const emptyCount = clickMenuItem("favorite", source, 3);
        assert.equal(emptyCount, 0);
        assert.equal(env.queueCalls.length, 0, "空结果不应调用替换队列");
        assert.equal(env.markCalls.length, 0);
    });

    it("三种策略都做了来源标记，且标记的是子集本身", () => {
        for (const strategy of ["random", "byArtist", "favorite"]) {
            reset();
            const source = makeTracks(
                Array.from({ length: 8 }, (_, i): [number, string] => [i, `S${i}`]),
            );
            source.forEach((t) => env.favorites.add(t.id));
            const count = clickMenuItem(strategy, source, 4);
            assert.equal(count, 4, `${strategy} 应返回 4`);
            assert.equal(env.markCalls.length, 1, `${strategy} 应标记来源一次`);
            assert.equal(env.markCalls[0].sheetId, "sheet-1");
            assert.equal(env.markCalls[0].items.length, 4);
            assert.ok(
                (env.markCalls[0].items as ITrack[]).every((i) =>
                    source.some((s) => s === i),
                ),
                `${strategy} 标记的对象应保持原引用`,
            );
        }
    });
});

/* ------------------------------------------------------------------ *
 * B. 配置钳制与边界
 * ------------------------------------------------------------------ */

describe("链路的配置钳制与边界", () => {
    it("K 非法值回退默认 20，越界值钳到 1–999", () => {
        reset();
        const source = makeTracks(
            Array.from({ length: 50 }, (_, i): [number, string] => [i, `S${i}`]),
        );
        assert.equal(clickMenuItem("random", source, undefined), 20);
        assert.equal((env.queueCalls[0] as ITrack[]).length, 20);

        reset();
        env.config["playMusic.randomSubsetSize"] = 0;
        assert.equal(clickMenuItem("random", source), 1);

        reset();
        env.config["playMusic.randomSubsetSize"] = 10000;
        assert.equal(clickMenuItem("random", source), 50, "K 大于 N 时取 N");
    });

    it("空列表点击不播放、不标记", () => {
        reset();
        const count = clickMenuItem("random", [], 20);
        assert.equal(count, 0);
        assert.equal(env.queueCalls.length, 0);
        assert.equal(env.markCalls.length, 0);
    });

    it("服务层只调用 playMusicWithReplaceQueue 这一个播放器 API", () => {
        // trackPlayer stub 只暴露这一个方法；若链路碰了音频/播放核心其它 API，
        // 会直接 TypeError。这里再断言它确实没被绕过。
        reset();
        const source = makeTracks([
            [1, "A"],
            [2, "B"],
        ]);
        clickMenuItem("random", source, 2);
        assert.equal(env.queueCalls.length, 1);
        assert.equal(env.queueCalls[0].length, 2);
    });

    it("byArtist 通过 applyMusicMeta 取 effective artist，但不 clone 对象", () => {
        reset();
        const source = makeTracks([
            [1, "A"],
            [2, "A"],
            [3, "B"],
        ]);
        clickMenuItem("byArtist", source, 3);
        assert.ok(env.metaCalls > 0, "应调用 applyMusicMeta 取歌手");
        const queue = env.queueCalls[0] as ITrack[];
        assert.ok(queue.every((i) => source.some((s) => s === i)));
    });
});

/* ------------------------------------------------------------------ *
 * C. UI 接线：三个菜单项各绑定了哪个策略
 * ------------------------------------------------------------------ */

describe("UI 菜单项与策略的绑定（静态核对）", () => {
    it("Body/index.tsx 三个 onClick 分别绑定 random / byArtist / favorite", () => {
        const bodyPath = path.join(
            srcRoot,
            "renderer",
            "components",
            "MusicSheetlikeView",
            "components",
            "Body",
            "index.tsx",
        );
        const source = fs.readFileSync(bodyPath, "utf8");
        assert.match(source, /onClick:\s*\(\)\s*=>\s*run\("random"\)/);
        assert.match(source, /onClick:\s*\(\)\s*=>\s*run\("byArtist"\)/);
        assert.match(source, /onClick:\s*\(\)\s*=>\s*run\("favorite"\)/);
        assert.match(
            source,
            /const source = filterMusicList \?\? musicList/,
            "抽样源应是当前可见列表",
        );
        assert.match(
            source,
            /const count = playSubset\(\s*source,\s*musicSheet,\s*strategy/,
        );
    });

    it("ContextMenu 的菜单项点击会同步执行 item.onClick", () => {
        const menuPath = path.join(
            srcRoot,
            "renderer",
            "components",
            "ContextMenu",
            "index.tsx",
        );
        const source = fs.readFileSync(menuPath, "utf8");
        assert.match(source, /item\.onClick\?\.\(\)/, "菜单项应调用 onClick 回调");
    });
});
