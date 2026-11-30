/**
 * 定位到歌单的挑选逻辑。
 *
 * 单独成文件是为了让 node:test 能直接加载：
 * 零依赖，不碰 Electron 与浏览器全局。
 */

/** 一个候选歌单 */
export interface ISheetCandidate {
    /** 歌单 id */
    id: string;
    /** 这首歌加入这个歌单的时间 */
    time: number;
}

/**
 * 挑一个要定位过去的歌单。
 *
 * 顺序：
 *
 * 1. **从哪个歌单打开的就回哪个歌单**（`originSheetId`）。
 *    同一首歌常常同时在「我喜欢」和好几个歌单里，
 *    只按时间挑，十有八九落到「我喜欢」——
 *    那是「喜欢」这个动作顺手加的，不是用户想看的歌单。
 * 2. 没有记录时，在**别的**歌单里挑最近加入的那一个。
 * 3. 只有「我喜欢」装着它时，才定位到「我喜欢」。
 *
 * @param matched 装着这首歌的歌单
 * @param originSheetId 记下来的「打开它的歌单」，没有就传 null
 * @param defaultSheetId 默认歌单（「我喜欢」）的 id
 * @returns 歌单 id；一个都没有就返回 null
 */
export function pickLocateSheetId(
    matched: ISheetCandidate[],
    originSheetId: string | null | undefined,
    defaultSheetId: string,
): string | null {
    const list = matched ?? [];
    if (!list.length) {
        return null;
    }

    // 1. 从哪个歌单打开的就回哪个
    if (originSheetId) {
        const origin = list.find((it) => it.id === originSheetId);
        if (origin) {
            return origin.id;
        }
    }

    // 2. 别的歌单里挑最近加入的
    const others = list.filter((it) => it.id !== defaultSheetId);
    const pool = others.length ? others : list;
    let best: ISheetCandidate | null = null;
    for (const item of pool) {
        if (!best || item.time > best.time) {
            best = item;
        }
    }
    return best?.id ?? null;
}
