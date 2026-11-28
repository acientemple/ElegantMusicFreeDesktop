/**
 * song-store 的默认实现（桌面版：本地 IndexedDB）。
 *
 * Web 版构建时这个路径会被 alias 到 `song-store-http.ts`（服务端存储）。
 */

import songStore from "./song-store-dexie";

export * from "./song-store-types";
export default songStore;
