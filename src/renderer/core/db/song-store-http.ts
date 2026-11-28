/**
 * song-store 的服务端实现（Web 版）。
 *
 * 由 webpack alias 接管：`@renderer/core/db/song-store` -> 本文件。
 * 桌面版走 `song-store.ts`（Dexie），两边接口一样。
 */

import {
    deleteJson,
    getJson,
    postJson,
    putJson,
} from "@/common/http-request";

import type {
    ISongCollection,
    ISongMusicStore,
    ISongStore,
} from "./song-store-types";

function httpCollection<T extends { platform: string; id: string }>(
    path: string,
): ISongCollection<T> {
    return {
        async getAll() {
            return await getJson<T[]>(path);
        },
        async put(item: T) {
            await putJson(path, item);
        },
        async remove(platform: string, id: string) {
            await deleteJson(
                `${path}?platform=${encodeURIComponent(
                    platform,
                )}&id=${encodeURIComponent(id)}`,
            );
        },
    };
}

const music: ISongMusicStore = {
    async get(platform: string, id: string) {
        return await getJson<IMusic.IMusicItem | null>(
            `/api/library/music?platform=${encodeURIComponent(
                platform,
            )}&id=${encodeURIComponent(id)}`,
        );
    },
    async getMany(refs) {
        if (!refs.length) {
            return [];
        }
        const batchPath = "/api/library/music/batch";
        const result = await postJson<(IMusic.IMusicItem | null)[]>(batchPath, {
            refs,
        });
        return result as (IMusic.IMusicItem | undefined)[];
    },
    async put(item: IMusic.IMusicItem) {
        await putJson("/api/library/music", item);
    },
};

const songStore: ISongStore = {
    meta: httpCollection<IMusic.IMusicMetaItem>("/api/library/meta"),
    mv: httpCollection<IMusic.IMusicMvItem>("/api/library/mv"),
    duration: httpCollection<IMusic.IMusicDurationItem>(
        "/api/library/duration",
    ),
    music,
};

export default songStore;
