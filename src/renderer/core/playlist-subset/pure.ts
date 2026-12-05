/**
 * 歌单随机 / 智能子集播放 —— 抽样判定逻辑。
 *
 * 零依赖：不 import 别名、不引用全局 namespace、不碰 window/document/
 * Electron/React，以便 node:test 直接加载
 * （见 docs/architecture/feature-guardrails.md）。
 *
 * 设计要点（见 docs/superpowers/specs/2026-12-05-playlist-subset-design.md）：
 * 策略只决定「选哪些歌」，不决定「按什么顺序播」——因此即使播放器
 * 处于 Shuffle 模式对队列二次洗牌，「覆盖多歌手」等性质依然成立。
 *
 * 随机源由调用方注入，本模块自身不调用 Math.random，
 * 保证单测可完全确定性复现。
 */

export type SubsetStrategy = "random" | "byArtist" | "favorite";

/** IMusic.IMusicItem 的结构化子集，避免 import 类型 */
export interface ISubsetItem {
    artist?: string;
    [k: string]: unknown;
}

export const MIN_SUBSET_SIZE = 1;
export const MAX_SUBSET_SIZE = 999;
export const DEFAULT_SUBSET_SIZE = 20;

/** 未知 / 空白歌手归入同一组 */
const UNKNOWN_ARTIST_KEY = "__unknown_artist__";

function normalizeArtist(artist?: string): string {
    const trimmed = typeof artist === "string" ? artist.trim() : "";
    return trimmed ? trimmed.toLocaleLowerCase() : UNKNOWN_ARTIST_KEY;
}

/**
 * 钳制子集数量。
 * null / undefined / 空串 / NaN / Infinity 视作「未填写」，回退默认值；
 * 不能走 Number()（Number(null) = 0 会被钳成最小值）。
 */
export function clampSubsetSize(raw: unknown): number {
    if (raw === null || raw === undefined || raw === "") {
        return DEFAULT_SUBSET_SIZE;
    }
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) {
        return DEFAULT_SUBSET_SIZE;
    }
    return Math.min(MAX_SUBSET_SIZE, Math.max(MIN_SUBSET_SIZE, Math.round(n)));
}

/**
 * 注入随机源的 Fisher–Yates 洗牌。
 * 返回新数组，不修改入参；对 random() 的越界 / NaN 返回值做钳制，
 * 保证下标始终落在 [0, i]。
 */
export function shuffleWithRandom<T>(
    items: T[],
    random: () => number,
): T[] {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
        const r = random();
        const raw = Number.isFinite(r) ? r : 0;
        const j = Math.min(i, Math.max(0, Math.floor(raw * (i + 1))));
        const tmp = result[i];
        result[i] = result[j];
        result[j] = tmp;
    }
    return result;
}

/**
 * 按歌手分层抽样：分组 → 组内洗牌 → 组间轮转各取 1 首，直到凑够 limit。
 *
 * 目的是让选中的集合覆盖尽量多不同歌手，而不是纯随机下可能出现的
 * 某一歌手独占多数。返回值顺序不代表播放顺序。
 */
export function pickByArtist<T extends ISubsetItem>(
    items: T[],
    limit: number,
    random: () => number,
    artistOf?: (item: T) => string,
): T[] {
    if (items.length === 0 || limit <= 0) {
        return [];
    }

    const groups = new Map<string, T[]>();
    for (const item of items) {
        const key = normalizeArtist(
            artistOf ? artistOf(item) : item.artist,
        );
        const group = groups.get(key);
        if (group) {
            group.push(item);
        } else {
            groups.set(key, [item]);
        }
    }

    // 组顺序也随机化，避免固定按原列表首个歌手优先
    const shuffledGroups = shuffleWithRandom(
        Array.from(groups.values()).map((group) =>
            shuffleWithRandom(group, random),
        ),
        random,
    );

    const result: T[] = [];
    let round = 0;
    while (result.length < limit) {
        let picked = false;
        for (const group of shuffledGroups) {
            if (round < group.length) {
                result.push(group[round]);
                picked = true;
                if (result.length >= limit) {
                    break;
                }
            }
        }
        if (!picked) {
            break;
        }
        round += 1;
    }
    return result;
}

export interface IBuildSubsetOptions<T> {
    strategy: SubsetStrategy;
    size: number;
    /** favorite 策略必填；缺失时返回空数组，不偷偷退化成全量 */
    isFavorite?: (item: T) => boolean;
    /**
     * byArtist 策略的分组 key 提取函数；默认读 item.artist。
     * 服务层用它套用 applyMusicMeta 的 effective artist，
     * 而结果数组仍保持原对象引用（不 clone）。
     */
    artistOf?: (item: T) => string;
    /** 由调用方注入，本模块不调用 Math.random */
    random: () => number;
}

/**
 * 统一入口：按策略生成子集。
 *
 * - 实际返回长度 = min(size, 可用条目数)，不补齐、不重复；
 * - 结果中的对象保持原引用（不 clone），供来源标记与播放器 indexMap 定位；
 * - favorite 未提供 isFavorite 时返回空数组。
 */
export function buildSubset<T extends ISubsetItem>(
    items: T[],
    options: IBuildSubsetOptions<T>,
): T[] {
    const { strategy, isFavorite, artistOf, random } = options;
    const size = clampSubsetSize(options.size);

    if (!items.length || size <= 0) {
        return [];
    }

    if (strategy === "favorite") {
        if (!isFavorite) {
            return [];
        }
        return shuffleWithRandom(items.filter(isFavorite), random).slice(
            0,
            size,
        );
    }

    if (strategy === "byArtist") {
        return pickByArtist(items, size, random, artistOf);
    }

    // strategy === "random" 及未知策略一律走纯随机
    return shuffleWithRandom(items, random).slice(0, size);
}
