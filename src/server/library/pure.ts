/**
 * 歌单库的纯逻辑：引用计数与导入合并。
 *
 * 单独成文件是为了让 `node:test` 能直接加载（不依赖 Electron、浏览器全局，
 * 也不碰 `@/` 别名）：运行时依赖只有 `../../../common/library-keys.ts`，
 * 那个文件本身没有任何依赖。
 */

import {
    refCountKey,
    sortIndexKey,
    timeStampKey,
} from "../../common/library-keys.ts";
import type {
    ILibraryData,
    ILibrarySnapshot,
    IImportResult,
    IWireMusic,
    IWireSheet,
} from "./types.ts";

/** 歌曲的唯一键 */
export function getMusicKey(platform: string, id: string): string {
    return `${platform}@${id}`;
}

export function findSheet(
    data: ILibraryData,
    sheetId: string,
): IWireSheet | undefined {
    return data.sheets.find((it) => it.id === sheetId);
}

export function findMusic(
    data: ILibraryData,
    platform: string,
    id: string,
): IWireMusic | undefined {
    return data.musicStore.find(
        (it) => it.platform === platform && it.id === id,
    );
}

export function getRefCount(music: IWireMusic): number {
    const count = music[refCountKey];
    return typeof count === "number" ? count : 0;
}

/**
 * 没人引用又没有内部数据（比如关联歌词）的歌要清掉。
 */
export function isOrphan(music: IWireMusic): boolean {
    return getRefCount(music) <= 0 && !music["$"];
}

/**
 * 按歌单重算引用计数。
 *
 * 导入时必须调这个：老 Dexie 数据里根本没有计数
 * （Symbol 键不会被 IndexedDB 持久化），客户端传过来的也不能信 ——
 * 只能自己按歌单数一遍。
 */
export function rebuildRefCounts(data: ILibraryData): void {
    const counter = new Map<string, number>();
    for (const sheet of data.sheets) {
        for (const ref of sheet.musicList ?? []) {
            const key = getMusicKey(ref.platform, ref.id);
            counter.set(key, (counter.get(key) ?? 0) + 1);
        }
    }
    data.musicStore = data.musicStore.filter((music) => {
        const count = counter.get(getMusicKey(music.platform, music.id)) ?? 0;
        if (count <= 0 && !music["$"]) {
            // 没人引用又没有内部数据，清掉
            return false;
        }
        music[refCountKey] = count;
        return true;
    });
}

/**
 * 导入快照。
 *
 * - `merge`（默认）：按歌单 id upsert，**服务端已有的歌单保留服务端版本**，
 *   只补缺失的；歌曲、覆盖信息、MV、时长同理（缺失才补）。
 *   这是迁移语义：不会把用户已经在 Web 端改过的东西覆盖掉。
 * - `overwrite`：全量替换，以导入方为准。
 */
export function importSnapshot(
    data: ILibraryData,
    snapshot: ILibrarySnapshot,
    mode: "merge" | "overwrite" = "merge",
): IImportResult {
    const result: IImportResult = {
        sheetsAdded: 0,
        sheetsSkipped: 0,
        musicAdded: 0,
        mode,
    };

    if (mode === "overwrite") {
        data.sheets = (snapshot?.sheets ?? []).map((it) => ({
            ...it,
            musicList: (it.musicList ?? []).map((ref) => ({ ...ref })),
        }));
        data.musicStore = (snapshot?.musicStore ?? []).map((it) => ({ ...it }));
        data.musicMeta = [...(snapshot?.musicMeta ?? [])];
        data.musicMv = [...(snapshot?.musicMv ?? [])];
        data.musicDuration = [...(snapshot?.musicDuration ?? [])];
        data.starredMusicSheets = [...(snapshot?.starredMusicSheets ?? [])];
        result.sheetsAdded = data.sheets.length;
        result.musicAdded = data.musicStore.length;
        rebuildRefCounts(data);
        return result;
    }

    for (const sheet of snapshot?.sheets ?? []) {
        if (findSheet(data, sheet.id)) {
            result.sheetsSkipped += 1;
            continue;
        }
        data.sheets.push({
            ...sheet,
            musicList: (sheet.musicList ?? []).map((ref) => ({ ...ref })),
        });
        result.sheetsAdded += 1;
    }

    for (const music of snapshot?.musicStore ?? []) {
        if (findMusic(data, music.platform, music.id)) {
            continue;
        }
        data.musicStore.push({ ...music });
        result.musicAdded += 1;
    }

    for (const item of snapshot?.musicMeta ?? []) {
        if (
            !data.musicMeta.some(
                (it) => it.platform === item.platform && it.id === item.id,
            )
        ) {
            data.musicMeta.push({ ...item });
        }
    }
    for (const item of snapshot?.musicMv ?? []) {
        if (
            !data.musicMv.some(
                (it) => it.platform === item.platform && it.id === item.id,
            )
        ) {
            data.musicMv.push({ ...item });
        }
    }
    for (const item of snapshot?.musicDuration ?? []) {
        if (
            !data.musicDuration.some(
                (it) => it.platform === item.platform && it.id === item.id,
            )
        ) {
            data.musicDuration.push({ ...item });
        }
    }
    for (const item of snapshot?.starredMusicSheets ?? []) {
        if (
            !data.starredMusicSheets.some(
                (it) => it.platform === item.platform && it.id === item.id,
            )
        ) {
            data.starredMusicSheets.push({ ...item });
        }
    }

    // 计数一律自己重数一遍
    rebuildRefCounts(data);
    return result;
}

export { refCountKey, sortIndexKey, timeStampKey };
