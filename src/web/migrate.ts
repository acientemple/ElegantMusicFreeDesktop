/**
 * 把浏览器里旧的 Dexie 歌单数据迁到服务端。
 *
 * Web 版阶段 1 的歌单存在浏览器的 IndexedDB 里；阶段 2 改存服务端，
 * 所以第一次启动时要把本地数据搬过去 —— 不能让用户重新建一遍歌单。
 *
 * 规则：
 * - 服务端已经有数据了 → **以服务端为准**，不动本地（本地那份留着当备份）
 * - 服务端是空的、本地有数据 → 上传，之后在 localStorage 记一笔，不再重复传
 * - 两边都空 → 什么都不做
 */

import {
    type ILibrarySnapshot,
    fillDefaultSheetTitle,
    toSnapshot,
} from "@/common/library-format";
import { getJson, postJson } from "@/common/http-request";
import musicSheetDB from "@renderer/core/db/music-sheet-db";
import defaultSheet from "@renderer/core/music-sheet/common/default-sheet";
import { getUserPreferenceIDB } from "@renderer/utils/user-perference";

/** 迁移完成的标记 */
const MIGRATE_FLAG = "musicfree-web.library-migrated";

export interface IMigrateResult {
    migrated: boolean;
    /** 没迁的原因 */
    reason?:
        | "already-migrated"
        | "server-not-empty"
        | "no-local-data"
        | "error";
    sheets?: number;
    music?: number;
}

/**
 * 读取浏览器里旧的 Dexie 数据，组装成可传输的快照。
 */
export async function readLocalSnapshot(): Promise<ILibrarySnapshot> {
    const [sheets, musicStore, musicMeta, musicMv, musicDuration] =
        await Promise.all([
            musicSheetDB.sheets.toArray(),
            musicSheetDB.musicStore.toArray(),
            musicSheetDB.musicMeta.toArray(),
            musicSheetDB.musicMv.toArray(),
            musicSheetDB.musicDuration.toArray(),
        ]);
    const starredMusicSheets =
        (await getUserPreferenceIDB("starredMusicSheets")) ?? [];

    return fillDefaultSheetTitle(
        toSnapshot({
            sheets: sheets as IMusic.IMusicSheetItem[],
            musicStore: musicStore as IMusic.IMusicItem[],
            musicMeta,
            musicMv,
            musicDuration,
            starredMusicSheets,
        }),
        defaultSheet.id,
        defaultSheet.title,
    );
}

/**
 * 迁移本地歌单到服务端。启动时调一次。
 */
export async function migrateLocalLibrary(): Promise<IMigrateResult> {
    try {
        if (localStorage.getItem(MIGRATE_FLAG)) {
            return { migrated: false, reason: "already-migrated" };
        }

        const status = await getJson<{
            initialized: boolean;
            sheetCount: number;
        }>("/api/library/status");

        if (status?.initialized) {
            // 服务端已经有数据了，以服务端为准
            localStorage.setItem(MIGRATE_FLAG, "1");
            return { migrated: false, reason: "server-not-empty" };
        }

        const snapshot = await readLocalSnapshot();
        if (!snapshot.sheets.length) {
            localStorage.setItem(MIGRATE_FLAG, "1");
            return { migrated: false, reason: "no-local-data" };
        }

        const result = await postJson<{
            sheetsAdded: number;
            musicAdded: number;
        }>("/api/library/import", {
            snapshot,
            mode: "merge",
            source: "web-migration",
        });

        localStorage.setItem(MIGRATE_FLAG, "1");
        console.log(
            `[web] 已把本地歌单迁移到服务端：${result.sheetsAdded} 个歌单 / ${result.musicAdded} 首歌`,
        );
        return {
            migrated: true,
            sheets: result.sheetsAdded,
            music: result.musicAdded,
        };
    } catch (e) {
        console.error("[web] 迁移本地歌单失败", e);
        return { migrated: false, reason: "error" };
    }
}
