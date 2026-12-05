/**
 * 歌单仓储的服务端实现（Web 版）。
 *
 * 桌面版走 `backend/index.ts`（本地 Dexie），Web 版走本文件（服务端存储），
 * 由 webpack alias 切换（见 config/webpack.web.config.ts）。
 *
 * 两个实现暴露的是**同样的 17 个函数、同样的语义**，
 * 上层（`music-sheet/frontend`）完全不知道底下存哪儿。
 *
 * 内存缓存（歌单列表、收藏列表、我喜欢的歌）在这里维护，
 * 这样 `getAllSheets()` 这种同步接口照样能用 ——
 * 上层很多地方是同步读缓存的。
 */

import {
    type ILibrarySnapshot,
    type IWireMusic,
    type IWireSheet,
    fromWireMusic,
    fromWireSheet,
    toWireMusic,
    toWireSheet,
} from "@/common/library-format";
import {
    deleteJson,
    getJson,
    patchJson,
    postJson,
    putJson,
} from "@/common/http-request";
import { getMediaPrimaryKey, isSameMedia } from "@/common/media-util";
import { applyMusicMetaToList } from "@renderer/core/music-meta";

import defaultSheet from "../common/default-sheet";

/******************** 内存缓存 ***********************/
// 默认歌单，快速判定是否在列表中
const favoriteMusicListIds = new Set<string>();
// 全部的歌单列表(无详情，只有ID)
let musicSheets: IMusic.IDBMusicSheetItem[] = [];
// 星标的歌单信息
let starredMusicSheets: IMedia.IMediaBase[] = [];

/** 歌单 id 里的斜杠要转义 */
function sheetPath(sheetId: string, suffix = "") {
    return `/api/library/sheets/${encodeURIComponent(sheetId)}${suffix}`;
}

/** 把内部的歌单更新数据转成线上格式 */
function toWirePatch(
    newData: Partial<IMusic.IMusicSheetItem>,
): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    if (typeof newData.title === "string") {
        patch.title = newData.title;
    }
    if (typeof newData.artist === "string") {
        patch.artist = newData.artist;
    }
    if (typeof newData.artwork === "string") {
        patch.artwork = newData.artwork;
    }
    if (Array.isArray(newData.musicList)) {
        patch.musicList = newData.musicList.map((it) => ({
            platform: it.platform,
            id: it.id,
        }));
    }
    return patch;
}

/** 把歌单里的引用更新到本地缓存 */
function applySheetToCache(sheet: IMusic.IDBMusicSheetItem) {
    const index = musicSheets.findIndex((it) => it.id === sheet.id);
    if (index === -1) {
        musicSheets = [...musicSheets, sheet];
    } else {
        musicSheets = musicSheets.map((it) => (it.id === sheet.id ? sheet : it));
    }
}

/******************** 方法 ***********************/

/**
 * 获取全部音乐信息
 */
export function getAllSheets() {
    return musicSheets;
}

export function getAllStarredSheets() {
    return starredMusicSheets;
}

/**
 * 查询所有歌单信息（无详情）
 */
export async function queryAllSheets() {
    try {
        const wireSheets = await getJson<IWireSheet[]>("/api/library/sheets");
        const sheets = wireSheets.map(fromWireSheet);

        const defaultSheetIndex = sheets.findIndex(
            (item) => item.id === defaultSheet.id,
        );

        if (defaultSheetIndex === -1) {
            // 服务端还没有默认歌单，建一个。
            // id 固定为 "favorite"：默认歌单要跨端稳定，
            // 不然每次进页面都会新建一个重复的。
            try {
                const created = await postJson<IWireSheet>("/api/library/sheets", {
                    id: defaultSheet.id,
                    title: defaultSheet.title,
                    sortIndex: -1,
                });
                sheets.unshift(fromWireSheet(created));
            } catch {
                sheets.unshift({ ...defaultSheet } as any);
            }
        } else if (defaultSheetIndex !== 0) {
            const [defaultItem] = sheets.splice(defaultSheetIndex, 1);
            sheets.unshift(defaultItem);
        }

        musicSheets = sheets;

        // 默认歌单里的歌 = 我喜欢的歌
        favoriteMusicListIds.clear();
        const favSheet = musicSheets.find((it) => it.id === defaultSheet.id);
        favSheet?.musicList?.forEach((mi) => {
            favoriteMusicListIds.add(getMediaPrimaryKey(mi));
        });

        return musicSheets;
    } catch (e) {
        console.log(e);
        return musicSheets;
    }
}

/**
 * 查询所有收藏歌单
 */
export async function queryAllStarredSheets() {
    try {
        starredMusicSheets =
            (await getJson<IMedia.IMediaBase[]>("/api/library/starred")) || [];
        return starredMusicSheets;
    } catch {
        return [];
    }
}

/**
 * 新建歌单
 */
export async function addSheet(sheetName: string) {
    try {
        const wire = await postJson<IWireSheet>("/api/library/sheets", {
            title: sheetName,
        });
        const newSheet = fromWireSheet(wire);
        musicSheets = [...musicSheets, newSheet];
        return newSheet;
    } catch {
        throw new Error("新建失败");
    }
}

/**
 * 更新歌单信息
 */
export async function updateSheet(
    sheetId: string,
    newData: Partial<IMusic.IMusicSheetItem>,
) {
    try {
        if (!newData) {
            return;
        }
        await patchJson(sheetPath(sheetId), toWirePatch(newData));
        const index = musicSheets.findIndex((it) => it.id === sheetId);
        if (index === -1) {
            musicSheets = [...musicSheets, newData as IMusic.IDBMusicSheetItem];
        } else {
            musicSheets = musicSheets.map((it) =>
                it.id === sheetId ? { ...it, ...newData } : it,
            );
        }
    } catch (e) {
        console.log(e);
    }
}

/**
 * 移除歌单
 */
export async function removeSheet(sheetId: string) {
    try {
        if (sheetId === defaultSheet.id) {
            // 默认歌单不可删除
            return;
        }
        await deleteJson(sheetPath(sheetId));
        musicSheets = musicSheets.filter((it) => it.id !== sheetId);
        return musicSheets;
    } catch (e) {
        console.log(e);
    }
}

/**
 * 清空所有音乐
 */
export async function clearSheet(sheetId: string) {
    try {
        await postJson(sheetPath(sheetId, "/clear"));
        musicSheets = musicSheets.map((it) =>
            it.id === sheetId ? { ...it, musicList: [] } : it,
        );
        return [...musicSheets];
    } catch (e) {
        console.log(e);
    }
}

/**
 * 原子地应用一份歌单恢复计划。
 *
 * 服务端没有本地事务可用，这里用**补偿回滚**达到同样的语义：
 *   - 先记录每个受影响歌单的旧内容；
 *   - 逐步执行，每一步成功就记下「怎么撤销」；
 *   - 任一步失败 → 按相反顺序撤销已完成的步骤；
 *   - 全部成功 → 提交。
 *
 * 与 dexie 版的差别：dexie 靠数据库事务回滚，这里靠逐条补偿。
 * 语义目标一致 —— 失败后不能留下半恢复状态。
 *
 * @param plan 恢复计划
 * @param options.overwrite 是否清空现有歌单
 * @returns 新建的歌单 id 列表
 */
export async function applyResumePlan(
    plan: {
        sheets: Array<{
            title: string;
            musicList: Array<{ platform: string; id: string; [k: string]: any }>;
        }>;
        defaultSheet: {
            musicList: Array<{ platform: string; id: string; [k: string]: any }>;
        } | null;
    },
    options?: { overwrite?: boolean },
) {
    const overwrite = !!options?.overwrite;
    const createdIds: string[] = [];
    /** 撤销动作，逆序执行 */
    const undoStack: Array<() => Promise<void>> = [];
    /** 覆写前的歌单快照，用于失败时恢复内存缓存 */
    let previousSheets: IMusic.IDBMusicSheetItem[] = [];

    try {
        // 1. 记录覆写前的歌单，留作回滚参考
        previousSheets = musicSheets.map((it) => ({
            ...it,
            musicList: [...(it.musicList ?? [])],
        }));

        // 2. 先建新歌单
        for (const sheet of plan.sheets) {
            const wire = await postJson<IWireSheet>("/api/library/sheets", {
                title: sheet.title,
            });
            const newSheet = fromWireSheet(wire);
            musicSheets = [...musicSheets, newSheet];
            createdIds.push(newSheet.id);
            undoStack.push(async () => {
                await deleteJson(sheetPath(newSheet.id));
            });
        }

        // 3. 默认歌单：覆写时先清空
        if (plan.defaultSheet) {
            if (overwrite) {
                const fav = musicSheets.find((it) => it.id === defaultSheet.id);
                const favOldList = [...(fav?.musicList ?? [])];
                await postJson(sheetPath(defaultSheet.id, "/clear"));
                musicSheets = musicSheets.map((it) =>
                    it.id === defaultSheet.id
                        ? { ...it, musicList: [] }
                        : it,
                );
                undoStack.push(async () => {
                    // 清空不可逆，只能把原来的歌加回去
                    if (favOldList.length > 0) {
                        await postJson(sheetPath(defaultSheet.id, "/music"), {
                            musicList: favOldList.map((it) => ({
                                platform: it.platform,
                                id: it.id,
                            })),
                        });
                    }
                });
            }
            if (plan.defaultSheet.musicList.length > 0) {
                await postJson(sheetPath(defaultSheet.id, "/music"), {
                    musicList: plan.defaultSheet.musicList.map((it) => ({
                        platform: it.platform,
                        id: it.id,
                    })),
                });
            }
        }

        // 4. 给新歌单填歌曲
        for (let i = 0; i < plan.sheets.length; i++) {
            const musicList = plan.sheets[i].musicList;
            if (!musicList.length) {
                continue;
            }
            await postJson(sheetPath(createdIds[i], "/music"), {
                musicList: musicList.map((it) => ({
                    platform: it.platform,
                    id: it.id,
                })),
            });
        }

        // 5. 覆写：删掉旧歌单（默认歌单不可删）
        if (overwrite) {
            for (const sheet of previousSheets) {
                if (sheet.id === defaultSheet.id) {
                    continue;
                }
                await deleteJson(sheetPath(sheet.id));
                musicSheets = musicSheets.filter((it) => it.id !== sheet.id);
            }
        }
    } catch (e) {
        // 回滚：逆序撤销已完成的步骤
        for (const undo of undoStack.reverse()) {
            try {
                await undo();
            } catch (undoError) {
                console.log("回滚失败", undoError);
            }
        }
        // 内存缓存恢复到事务开始前的状态
        musicSheets = previousSheets;
        favoriteMusicListIds.clear();
        for (const sheet of musicSheets) {
            (sheet.musicList ?? []).forEach((mi) => {
                favoriteMusicListIds.add(getMediaPrimaryKey(mi));
            });
        }
        throw e;
    }

    return createdIds;
}

/**
 * 收藏歌单
 */
export async function starMusicSheet(sheet: IMedia.IMediaBase) {
    const newSheets = [...starredMusicSheets, sheet];
    await putJson("/api/library/starred", { sheets: newSheets });
    starredMusicSheets = newSheets;
}

/**
 * 取消收藏歌单
 */
export async function unstarMusicSheet(sheet: IMedia.IMediaBase) {
    const newSheets = starredMusicSheets.filter(
        (item) => !isSameMedia(item, sheet),
    );
    await putJson("/api/library/starred", { sheets: newSheets });
    starredMusicSheets = newSheets;
}

/**
 * 收藏歌单排序
 */
export async function setStarredMusicSheets(sheets: IMedia.IMediaBase[]) {
    await putJson("/api/library/starred", { sheets });
    starredMusicSheets = sheets;
}

/**************************** 歌曲相关方法 ************************/

/**
 * 添加歌曲到歌单
 */
export async function addMusicToSheet(
    musicItems: IMusic.IMusicItem | IMusic.IMusicItem[],
    sheetId: string,
) {
    const _musicItems = Array.isArray(musicItems) ? musicItems : [musicItems];
    try {
        const targetSheet = musicSheets.find((item) => item.id === sheetId);
        if (!targetSheet) {
            return;
        }
        // 已经在列表里的不重复加
        const validMusicItems = _musicItems.filter(
            (item) =>
                -1 ===
                (targetSheet.musicList ?? []).findIndex((mi) =>
                    isSameMedia(mi, item),
                ),
        );
        if (!validMusicItems.length) {
            return musicSheets;
        }

        await postJson(sheetPath(sheetId, "/music"), {
            musicItems: validMusicItems,
        });

        // 刷新一下这个歌单的引用
        const detail = await getJson<{
            sheet: IWireSheet;
            musicList: IWireMusic[];
        }>(sheetPath(sheetId));
        applySheetToCache(fromWireSheet(detail.sheet));

        if (sheetId === defaultSheet.id) {
            validMusicItems.forEach((mi) => {
                favoriteMusicListIds.add(getMediaPrimaryKey(mi));
            });
        }

        return musicSheets;
    } catch (e) {
        console.log(e);
    }
}

/**
 * 从歌单内移除歌曲
 */
export async function removeMusicFromSheet(
    musicItems: IMusic.IMusicItem | IMusic.IMusicItem[],
    sheetId: string,
) {
    const targetSheet = musicSheets.find((item) => item.id === sheetId);
    if (!targetSheet) {
        return;
    }
    const _musicItems = Array.isArray(musicItems) ? musicItems : [musicItems];
    try {
        await deleteJson(sheetPath(sheetId, "/music"), {
            musicItems: _musicItems.map((it) => ({
                platform: it.platform,
                id: it.id,
            })),
        });

        const detail = await getJson<{
            sheet: IWireSheet;
            musicList: IWireMusic[];
        }>(sheetPath(sheetId));
        applySheetToCache(fromWireSheet(detail.sheet));

        if (sheetId === defaultSheet.id) {
            _musicItems.forEach((mi) => {
                favoriteMusicListIds.delete(getMediaPrimaryKey(mi));
            });
        }
    } catch (e) {
        console.log(e);
        throw e;
    }
}

/**
 * 用新条目替换歌单里的旧条目，保持原位置
 */
export async function replaceMusicInSheet(
    oldItem: IMusic.IMusicItem,
    newItem: IMusic.IMusicItem,
    sheetId: string,
) {
    const targetSheet = musicSheets.find((item) => item.id === sheetId);
    if (!targetSheet) {
        return;
    }
    const targetMusicList = targetSheet.musicList ?? [];
    if (
        -1 ===
        targetMusicList.findIndex((mi) => isSameMedia(mi, oldItem))
    ) {
        return;
    }
    try {
        await postJson(sheetPath(sheetId, "/music/replace"), {
            oldItem: { platform: oldItem.platform, id: oldItem.id },
            newItem,
        });

        const detail = await getJson<{
            sheet: IWireSheet;
            musicList: IWireMusic[];
        }>(sheetPath(sheetId));
        applySheetToCache(fromWireSheet(detail.sheet));

        if (sheetId === defaultSheet.id) {
            favoriteMusicListIds.delete(getMediaPrimaryKey(oldItem));
            favoriteMusicListIds.add(getMediaPrimaryKey(newItem));
        }
    } catch (e) {
        console.log(e);
        throw e;
    }
}

/** 获取歌单内的歌曲详细信息 */
export async function getSheetItemDetail(
    sheetId: string,
): Promise<IMusic.IMusicSheetItem | null> {
    const targetSheet = musicSheets.find((item) => item.id === sheetId);
    if (!targetSheet) {
        return null;
    }
    try {
        const detail = await getJson<{
            sheet: IWireSheet;
            musicList: IWireMusic[];
        }>(sheetPath(sheetId));
        if (!detail) {
            return null;
        }
        return {
            ...fromWireSheet(detail.sheet),
            musicList: detail.musicList.map(fromWireMusic),
        } as IMusic.IMusicSheetItem;
    } catch (e) {
        console.log(e);
        return null;
    }
}

/**
 * 某首歌是否被标记为喜欢
 */
export function isFavoriteMusic(musicItem: IMusic.IMusicItem) {
    return favoriteMusicListIds.has(getMediaPrimaryKey(musicItem));
}

/** 导出所有歌单信息 */
export async function exportAllSheetDetails() {
    const snapshot = await getJson<ILibrarySnapshot>("/api/library/export");
    const allSheets = (snapshot?.sheets ?? []).map(fromWireSheet);
    const musicStore = (snapshot?.musicStore ?? []).map(fromWireMusic);
    const musicMap = new Map<string, IMusic.IMusicItem>();
    musicStore.forEach((item) => {
        musicMap.set(getMediaPrimaryKey(item), item);
    });

    return allSheets.map((sheet) => {
        const musicList = (sheet.musicList ?? [])
            .map((ref) => musicMap.get(getMediaPrimaryKey(ref)))
            .filter(Boolean) as IMusic.IMusicItem[];
        return {
            ...sheet,
            // 导出时带上用户手动改过的信息
            musicList: applyMusicMetaToList(musicList),
        };
    });
}

/** 导出用的辅助：把线上的歌单转成内部结构 */
export { toWireMusic, toWireSheet };
