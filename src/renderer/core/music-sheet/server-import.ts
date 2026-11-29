/**
 * 「从服务端导入歌单」的能力入口。
 *
 * 桌面版没有服务端，这是一份空实现（`hasServerLibrary()` 恒为 false，
 * 界面不会显示这个入口）。
 *
 * Web 版构建时这个路径会被 alias 换成 `src/web/server-import.ts`（真实现），
 * 见 config/webpack.web.config.ts —— 与歌单仓储那套 alias 是同一个套路。
 */

export interface IServerImportResult {
    /** 导入的歌单数 */
    sheets: number;
    /** 导入的歌曲数 */
    music: number;
}

/** 当前环境有没有服务端可以导入 */
export function hasServerLibrary(): boolean {
    return false;
}

/**
 * 把服务端的歌单导入到本地。
 *
 * 桌面版没有服务端，调用它是个空操作。
 */
export async function importLibraryFromServer(): Promise<
    IServerImportResult
> {
    return { sheets: 0, music: 0 };
}
