import { getGlobalContext } from "@shared/global-context/renderer";

/**
 * 当前是不是跑在 Web 端（浏览器里）。
 *
 * 桌面版通过 `getGlobalContext().platform` 拿到 "win32" / "darwin" / "linux"，
 * Web 版的桥给的是 "web"（见 `src/web/bridge.ts`）。
 *
 * 用它来区分「只有桌面才有的能力」：窗口控制、迷你模式、桌面歌词、
 * 本地音乐、下载到磁盘等。
 */
export function isWeb() {
    try {
        return getGlobalContext()?.platform === "web";
    } catch {
        return false;
    }
}
