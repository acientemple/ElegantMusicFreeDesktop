/**
 * 从服务端把歌单拉进浏览器本地。
 *
 * 背景：网页版的歌单最终存浏览器的 IndexedDB（复用桌面版的 Dexie 实现），
 * 这样服务端可以做成完全无状态的，部署到免费 PaaS 不用挂持久卷。
 *
 * 但这带来一个问题：**换一台设备（比如从电脑换到 iPhone）时，本地是空的**。
 * 服务端那份库（从桌面版同步过去的）还在，于是需要一条把它拉回本地的路。
 *
 * 导入走的是 `BackupResume.resume` —— 它通过 `MusicSheet.frontend` 写数据，
 * 对「本地 Dexie」和「服务端」两种后端都通用，所以这里只需要把
 * 服务端的快照格式翻译成应用自己的备份格式。
 */

import {
    type ILibrarySnapshot,
    fromSnapshot,
} from "@/common/library-format";
import { getJson, postJson } from "@/common/http-request";
import { getMediaPrimaryKey } from "@/common/media-util";
import MusicSheet from "@renderer/core/music-sheet";
import { exportLibrarySnapshot } from "@renderer/core/music-sheet/backend/dexie";
import defaultSheet from "@renderer/core/music-sheet/common/default-sheet";

export interface IImportFromServerResult {
    /** 导入的歌单数 */
    sheets: number;
    /** 导入的歌曲数 */
    music: number;
}

/**
 * 服务端快照 → 应用自己的备份格式（`{ musicSheets: [...] }`）。
 *
 * 服务端存的是「引用」（platform + id），备份格式存的是完整歌曲对象，
 * 所以要用 musicStore 把引用还原成完整歌曲。
 */
export function snapshotToBackup(snapshot: ILibrarySnapshot): {
    musicSheets: {
        id: string;
        title: string;
        musicList: IMusic.IMusicItem[];
    }[];
} {
    const { sheets, musicStore } = fromSnapshot(snapshot);

    const musicMap = new Map<string, IMusic.IMusicItem>();
    for (const item of musicStore) {
        musicMap.set(getMediaPrimaryKey(item), item);
    }

    const musicSheets = sheets.map((sheet) => ({
        id: sheet.id,
        title: sheet.title,
        musicList: (sheet.musicList ?? [])
            .map((ref) => musicMap.get(getMediaPrimaryKey(ref)))
            .filter(Boolean) as IMusic.IMusicItem[],
    }));

    return { musicSheets };
}

/** 服务端库的状态（有没有东西可导） */
export async function fetchServerLibraryStatus(): Promise<{
    initialized: boolean;
    sheetCount: number;
    musicCount: number;
    /**
     * 服务端库的版本号。
     *
     * 每次改动库都会刷新它，网页版靠它判断「服务端是不是变过了」——
     * 变了才需要重新导入（以前是一次性标记，推了新歌单也进不来）。
     */
    updatedAt: number;
}> {
    return await getJson("/api/library/status");
}

/**
 * 把本地的歌单推回服务端。
 *
 * 服务端在 Render 免费层**没有持久磁盘**：每次重新部署 `/data` 都会被清空，
 * 那份共享库就没了。桌面版启动时会推一次救回来，但只用网页版的用户没人救。
 *
 * 所以网页版也推：服务端是空的就把本地推回去。
 *
 * 用的是 merge 模式（服务端已有的歌单优先，不覆盖）——
 * 不会因为网页版的数据比较旧就把服务端的好数据盖掉。
 */
export async function pushLibraryToServer(): Promise<{
    pushed: boolean;
    reason?: string;
}> {
    try {
        const snapshot = await exportLibrarySnapshot();
        const musicCount = snapshot.musicStore?.length ?? 0;
        if (!snapshot.sheets?.length || !musicCount) {
            // 本地没东西可推，推上去也是空的
            return { pushed: false, reason: "no-local-data" };
        }
        await postJson("/api/library/import", {
            snapshot,
            mode: "merge",
            source: "web",
        });
        return { pushed: true };
    } catch (e) {
        console.log("[web] 推送歌单到服务端失败", e);
        return { pushed: false, reason: "error" };
    }
}

/**
 * 把服务端的歌单导入到浏览器本地。
 *
 * 追加模式：不会清掉本地已有的歌单。
 *
 * 但**同名歌单不新建**——本地已经有同名歌单就把歌合并进去。
 * 导入是「合并」而不是「复制」，否则每次导入都会多出一份同名歌单。
 */
export async function importLibraryFromServer(): Promise<
    IImportFromServerResult
> {
    const snapshot = await getJson<ILibrarySnapshot>("/api/library/export");
    const backup = snapshotToBackup(snapshot);

    await mergeDuplicateLocalSheets();

    const localSheets = MusicSheet.frontend.getAllSheets();

    let sheets = 0;
    let music = 0;

    for (const sheet of backup.musicSheets) {
        if (sheet.id === defaultSheet.id) {
            // 默认歌单统一并入「我喜欢」
            await MusicSheet.frontend.addMusicToFavorite(sheet.musicList);
            sheets++;
            music += sheet.musicList.length;
            continue;
        }
        const existing = localSheets.find((it) => it.title === sheet.title);
        const targetId =
            existing?.id ??
            (await MusicSheet.frontend.addSheet(sheet.title)).id;
        await MusicSheet.frontend.addMusicToSheet(sheet.musicList, targetId);
        sheets++;
        music += sheet.musicList.length;
    }

    return { sheets, music };
}

/**
 * 把本地同名的歌单合并成一个。
 *
 * 导入过一次之后如果再导一次，就会多出同名歌单；
 * 合并之后本地歌单列表始终是干净的。
 */
async function mergeDuplicateLocalSheets() {
    const sheets = MusicSheet.frontend.getAllSheets();
    const firstByTitle = new Map<string, IMusic.IDBMusicSheetItem>();

    for (const sheet of sheets) {
        if (sheet.id === defaultSheet.id) {
            continue;
        }
        const first = firstByTitle.get(sheet.title);
        if (!first) {
            firstByTitle.set(sheet.title, sheet);
            continue;
        }
        // 把重复歌单里的歌并进第一个，然后删掉重复的那个
        const detail = await MusicSheet.frontend.getSheetItemDetail(sheet.id);
        if (detail?.musicList?.length) {
            await MusicSheet.frontend.addMusicToSheet(
                detail.musicList,
                first.id,
            );
        }
        await MusicSheet.frontend.removeSheet(sheet.id);
    }
}
