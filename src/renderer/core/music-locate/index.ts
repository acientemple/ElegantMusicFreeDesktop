/**
 * 定位歌曲在列表中的位置：
 *
 * 在播放队列里点一首歌时，找到它所在的歌单，跳过去并把那一行滚到眼前、
 * 选中它，这样就不用自己在歌单里翻找了。
 */

import { getMediaPrimaryKey } from "@/common/media-util";
import { localPluginName } from "@/common/constant";
import Store from "@/common/store";

interface ILocateTarget {
    /** platform@id */
    key: string;
    /** 要定位到哪个歌单（id），只有这个歌单里的列表才会响应 */
    sheetId?: string;
    /** 每次请求都会变，用来触发订阅方 */
    nonce: number;
}

const locateStore = new Store<ILocateTarget>({
    key: "",
    nonce: 0,
});

/** 请求定位到某首歌（指定歌单） */
export function requestLocateMusic(
    musicItem: IMedia.IMediaBase,
    sheetId?: string,
) {
    const current = locateStore.getValue();
    locateStore.setValue({
        key: getMediaPrimaryKey(musicItem),
        sheetId,
        nonce: current.nonce + 1,
    });
}

/** 定位到了就清掉，免得以后打开同一个列表又乱跳 */
export function clearLocateTarget() {
    const current = locateStore.getValue();
    if (!current.key) {
        return;
    }
    locateStore.setValue({
        key: "",
        nonce: current.nonce + 1,
    });
}

/**
 * 记下每首歌是从哪个歌单打开的。
 *
 * 同一首歌常常同时在「我喜欢」和好几个歌单里。
 * 只按「最近加入的歌单」挑，十有八九落到「我喜欢」——
 * 那不是用户想看的歌单，是「喜欢」这个动作顺手加的。
 *
 * 所以在歌单里点歌播放时，把「这个歌单」记下来：
 * 定位时优先回到它。
 */
const originSheetMap = new Map<string, string>();

/** 最多记多少条。歌单可能有上千首，超出后丢掉最老的 */
const ORIGIN_SHEET_LIMIT = 2000;

/**
 * 记下这些歌是从哪个歌单打开的。
 *
 * 整个列表一起记：把整个歌单塞进播放队列时，
 * 队列里的每一首都是从这个歌单来的，
 * 之后在队列里点其中任意一首，定位都应该回这个歌单。
 *
 * @param sheetId 歌单 id
 * @param musicItems 歌（单个或一批）
 */
export function markMusicOriginSheet(
    sheetId: string,
    musicItems: IMedia.IMediaBase | IMedia.IMediaBase[],
) {
    if (!sheetId) {
        return;
    }
    const list = Array.isArray(musicItems) ? musicItems : [musicItems];
    for (const item of list) {
        if (!item) {
            continue;
        }
        const key = getMediaPrimaryKey(item);
        // 重新插到队尾，满了以后丢的是最老的那条
        originSheetMap.delete(key);
        originSheetMap.set(key, sheetId);
    }
    while (originSheetMap.size > ORIGIN_SHEET_LIMIT) {
        const oldest = originSheetMap.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        originSheetMap.delete(oldest);
    }
}

/** 这首歌是从哪个歌单打开的。没有记录就返回 null */
export function getMusicOriginSheet(
    musicItem: IMedia.IMediaBase | null | undefined,
): string | null {
    if (!musicItem) {
        return null;
    }
    return originSheetMap.get(getMediaPrimaryKey(musicItem)) ?? null;
}

/**
 * 这个列表能不能当「打开它的歌单」记下来。
 *
 * 只有**本地歌单**行：定位是「在我的歌单里找这首歌」，
 * 远端歌单（网易云的歌单、专辑页、排行榜）不在这个范围里。
 *
 * @returns 能记就返回歌单 id，不能记返回空串
 */
export function getTrackableSheetId(
    sheet?: IMusic.IMusicSheetItem | null,
): string {
    if (!sheet?.id || sheet.platform !== localPluginName) {
        return "";
    }
    return sheet.id;
}

/** 订阅定位请求 */
export function useLocateTarget() {
    return locateStore.useValue();
}
