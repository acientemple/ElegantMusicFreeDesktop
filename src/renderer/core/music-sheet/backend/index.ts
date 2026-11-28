/**
 * 歌单仓储的默认实现（桌面版：本地 Dexie）。
 *
 * Web 版构建时这个路径会被 alias 到 `backend/http.ts`（服务端存储），
 * 见 config/webpack.web.config.ts。
 *
 * 需要明确用本地 Dexie 实现的地方（比如桌面版往服务端推数据），
 * 直接 import `./dexie`，别走这个入口。
 */

export * from "./dexie";
