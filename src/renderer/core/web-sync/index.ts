/**
 * 桌面版 → Web 服务端的数据推送。
 *
 * 桌面版继续用本地 Dexie 存歌单（离线可用、不依赖服务端），
 * 但启动时会把本地数据推一份到 Web 服务端，好让浏览器里也能看到这些歌单。
 *
 * 这是**迁移**，不是双向同步：
 * - 服务端已有的歌单不会被覆盖（服务端优先）
 * - 桌面版之后的改动不会自动同步过去
 *
 * 推不出去不是错误 —— 没配地址、服务端没起、网络不通，都只是跳过。
 */

import { postJson } from "@/common/http-request";
import { fillDefaultSheetTitle } from "@/common/library-format";
import AppConfig from "@shared/app-config/renderer";
import { exportLibrarySnapshot } from "@renderer/core/music-sheet/backend/dexie";
import defaultSheet from "@renderer/core/music-sheet/common/default-sheet";

export interface IPushResult {
    pushed: boolean;
    reason?: string;
    sheetsAdded?: number;
    sheetsSkipped?: number;
    musicAdded?: number;
}

/** 取配置里的服务端地址 */
export function getWebServerUrl(): string {
    const url = AppConfig.getConfig("webServer.url");
    return (url ?? "").trim().replace(/\/+$/, "");
}

/**
 * 把本地歌单推到服务端。
 *
 * @param mode merge = 服务端已有的歌单保留（迁移语义）；overwrite = 以本地为准
 * @param urlOverride 直接指定服务端地址。
 *   配置写入是异步的（走 IPC），刚 setConfig 完立刻 getConfig 拿到的还是旧值，
 *   所以「在设置页填地址 → 立刻推送」这条路径必须把地址显式传进来。
 */
export async function pushLibraryToWebServer(
    mode: "merge" | "overwrite" = "merge",
    urlOverride?: string,
): Promise<IPushResult> {
    const url = (urlOverride ?? getWebServerUrl())
        .trim()
        .replace(/\/+$/, "");
    if (!url) {
        return { pushed: false, reason: "no-url" };
    }
    try {
        const snapshot = fillDefaultSheetTitle(
            await exportLibrarySnapshot(),
            defaultSheet.id,
            defaultSheet.title,
        );
        if (!snapshot.sheets.length) {
            return { pushed: false, reason: "no-local-data" };
        }
        const result = await postJson<{
            sheetsAdded: number;
            sheetsSkipped: number;
            musicAdded: number;
        }>(`${url}/api/library/import`, {
            snapshot,
            mode,
            source: "desktop",
        });
        return { pushed: true, ...result };
    } catch (e) {
        console.log("[web-sync] 推送歌单到服务端失败", e);
        return { pushed: false, reason: "error" };
    }
}
