/**
 * 线上格式用到的键名。
 *
 * 单独成文件（不依赖任何东西）是为了让 `node:test` 能直接加载：
 * 服务端的纯逻辑模块要能在 Node 里跑，不能碰到 `@/` 别名或 Electron。
 *
 * 应用内部用的是 Symbol 键（见 `@/common/constant`），
 * 但 JSON 传不了 Symbol，接口上一律用这里的字符串键。
 */

/** 歌单内歌曲的排序 */
export const sortIndexKey = "$sortIndex";
/** 加入歌单的时间 */
export const timeStampKey = "$timeStamp";
/** 歌曲被多少个歌单引用 */
export const refCountKey = "$ref";
