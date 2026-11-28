/**
 * song-store 的 Dexie 实现（桌面版）。
 *
 * 桌面版继续用浏览器的 IndexedDB —— 离线可用、不依赖服务端。
 * Web 版用 `song-store-http.ts`，由 webpack alias 切换。
 */

import musicSheetDB from "@renderer/core/db/music-sheet-db";

import type {
    ISongCollection,
    ISongMusicStore,
    ISongStore,
} from "./song-store-types";

function dexieCollection<T extends { platform: string; id: string }>(
    table: {
        toArray(): Promise<T[]>;
        put(item: T): Promise<unknown>;
        delete(key: [string, string]): Promise<void>;
    },
): ISongCollection<T> {
    return {
        async getAll() {
            return await table.toArray();
        },
        async put(item: T) {
            await table.put(item);
        },
        async remove(platform: string, id: string) {
            await table.delete([platform, id]);
        },
    };
}

const musicStore: ISongMusicStore = {
    async get(platform: string, id: string) {
        return await musicSheetDB.musicStore.get([platform, id]);
    },
    async getMany(refs) {
        if (!refs.length) {
            return [];
        }
        const result = await musicSheetDB.musicStore.bulkGet(
            refs.map((it) => [it.platform, it.id]),
        );
        return result as (IMusic.IMusicItem | undefined)[];
    },
    async put(item: IMusic.IMusicItem) {
        // 表的类型要求带引用计数，实际存进去的条目可能没有（那个字段是 Symbol 键，不落盘）
        await musicSheetDB.musicStore.put(item as any);
    },
};

const songStore: ISongStore = {
    meta: dexieCollection<IMusic.IMusicMetaItem>(musicSheetDB.musicMeta),
    mv: dexieCollection<IMusic.IMusicMvItem>(musicSheetDB.musicMv),
    duration: dexieCollection<IMusic.IMusicDurationItem>(
        musicSheetDB.musicDuration,
    ),
    music: musicStore,
};

export default songStore;
