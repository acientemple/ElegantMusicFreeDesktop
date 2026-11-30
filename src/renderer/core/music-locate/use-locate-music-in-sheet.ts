import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { getMediaPrimaryKey, isSameMedia } from "@/common/media-util";
import { localPluginName, timeStampSymbol } from "@/common/constant";
import MusicSheet from "@renderer/core/music-sheet";
import { getRecentlyPlaylist } from "@renderer/core/recently-playlist";
import { musicDetailShownStore } from "@renderer/components/MusicDetail/store";
import mvPlayerStore, {
    hideMVPlayer,
} from "@renderer/components/Modal/templates/MVPlayer/store";
import { requestLocateMusic, getMusicOriginSheet } from "./index";
import { pickLocateSheetId } from "./pure";

/**
 * 歌词详情层和 MV 播放器都是盖在页面上的全屏覆盖层，
 * 定位要露出歌单页，所以跳转前先把它们收掉。
 */
function closeCoveringLayers() {
    if (mvPlayerStore.getValue()?.visible) {
        hideMVPlayer();
    }
    musicDetailShownStore.setValue(false);
}

/**
 * 定位某首歌所在的歌单：跳过去，歌单列表会自动滚到那首歌并选中它。
 *
 * 查找顺序：
 * 1. **从哪个歌单打开的就回哪个歌单**（`getMusicOriginSheet` 记下来的）；
 * 2. 没有记录时，在别的歌单里挑最近加入的那一个 ——
 *    「我喜欢」排在最后：它是「喜欢」这个动作顺手加的，几乎每首歌都在里面，
 *    总抢在前面就永远定位不到用户真正想看的歌单；
 * 3. 都没有就看看最近播放；
 * 4. 实在没有就提示。
 *
 * 不处理面板显隐：需要收起面板的入口自己按返回值决定
 * （返回 `true` 表示确实跳转了，`false` 表示只弹了提示）。
 */
export function useLocateMusicInSheet() {
    const navigate = useNavigate();
    const { t } = useTranslation();

    return useCallback(
        (musicItem: IMusic.IMusicItem): boolean => {
            const key = getMediaPrimaryKey(musicItem);
            // 所有装着这首歌的歌单
            const matched = MusicSheet.frontend.getAllSheets().filter((sheet) =>
                (sheet.musicList ?? []).some(
                    (it) => getMediaPrimaryKey(it) === key,
                ),
            );

            let targetSheetId: string | null = null;

            // 候选歌单：装着这首歌的那些
            const candidates = matched.map((sheet) => {
                const ref = (sheet.musicList ?? []).find(
                    (it) => getMediaPrimaryKey(it) === key,
                );
                return {
                    id: sheet.id,
                    time: ref?.[timeStampSymbol] ?? 0,
                };
            });
            targetSheetId = pickLocateSheetId(
                candidates,
                getMusicOriginSheet(musicItem),
                MusicSheet.defaultSheet.id,
            );

            if (targetSheetId) {
                closeCoveringLayers();
                requestLocateMusic(musicItem, targetSheetId);
                navigate(
                    `/main/musicsheet/${encodeURIComponent(
                        localPluginName,
                    )}/${encodeURIComponent(targetSheetId)}`,
                );
                return true;
            }
            // 不在任何歌单里的话，看看最近播放里有没有
            if (
                getRecentlyPlaylist().some((it) => isSameMedia(it, musicItem))
            ) {
                closeCoveringLayers();
                requestLocateMusic(musicItem, "recently-play");
                navigate("/main/recently_play");
                return true;
            }
            toast.info(t("panel.play_list_locate_not_found"));
            return false;
        },
        [navigate, t],
    );
}
