/**
 * 「从服务端导入歌单」的 Web 版实现。
 *
 * 桌面版没有服务端，这层由 webpack alias 换掉
 * （见 config/webpack.web.config.ts）。
 */

import { getJson } from "@/common/http-request";
import type { IServerImportResult } from "@renderer/core/music-sheet/server-import";

import {
    fetchServerLibraryStatus,
    importLibraryFromServer as importFromServer,
} from "./import-from-server";

/** 服务端有东西可导才有这个入口 */
export function hasServerLibrary(): boolean {
    return true;
}

/** 把服务端的歌单导入到浏览器本地 */
export async function importLibraryFromServer(): Promise<
    IServerImportResult
> {
    return await importFromServer();
}

/** 服务端库的状态（有没有东西可导） */
export { fetchServerLibraryStatus };
