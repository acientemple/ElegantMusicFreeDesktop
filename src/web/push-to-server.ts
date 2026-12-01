/**
 * 把浏览器里的歌单推回服务端。
 *
 * ## 为什么需要写这条路
 *
 * 服务端那份共享库在 Render 免费层**没有持久盘**：每次重新部署，
 * `/data` 都被清空。真正的主副本有两份 —— 桌面版的 IndexedDB 与
 * 浏览器的 IndexedDB，**两边都不会因为部署而丢数据**。
 *
 * 所以服务端的库只是个「中转站」，空了就得有人把它填回去：
 *
 * - 桌面端在线 → 桌面端补推（它是主副本，用 overwrite）
 * - 桌面端不在线 → 网页版补推（用 merge，这是本文件的活）
 *
 * 两条路不会互相挡：merge 只补服务端没有的歌单，
 * 而桌面端后续的 overwrite 会以它那份为准。
 */

import { postJson } from "@/common/http-request";
import { exportLibrarySnapshot } from "@renderer/core/music-sheet/backend/dexie";

export interface IPushToServerResult {
    pushed: boolean;
    reason?: string;
}

/**
 * 把本地歌单推给服务端（merge 模式）。
 *
 * 只在「服务端库是空的」时才会被调用 ——
 * 服务端有东西的时候网页版不写它，免得网页版的旧数据挡住桌面版的更新。
 */
export async function pushLibraryToServer(): Promise<IPushToServerResult> {
    try {
        const snapshot = await exportLibrarySnapshot();
        if (!snapshot.sheets?.length) {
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
