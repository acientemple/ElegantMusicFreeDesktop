import { useTranslation } from "react-i18next";

import { normalizeDuration } from "@/common/duration-util";
import { secondsToDuration } from "@/common/time-util";

interface IProps {
    musicList: IMusic.IMusicItem[];
    onPlay: (musicItem: IMusic.IMusicItem) => void;
    /** 加入当前选中的歌单 */
    onAddToSheet?: (musicItem: IMusic.IMusicItem) => void;
    onLoadMore: () => void;
    loading: boolean;
    hasMore: boolean;
}

export default function MusicList(props: IProps) {
    const { t } = useTranslation();

    if (!props.musicList.length) {
        return (
            <div className="web-empty">
                {props.loading ? t("common.loading") : t("empty.hint_empty")}
            </div>
        );
    }

    return (
        <div className="web-list">
            {props.musicList.map((musicItem, index) => {
                const duration = normalizeDuration(musicItem.duration);
                return (
                    <div
                        className="web-list-item"
                        key={`${musicItem.platform}-${musicItem.id}-${index}`}
                        onDoubleClick={() => props.onPlay(musicItem)}
                    >
                        <img
                            className="web-cover"
                            src={musicItem.artwork || ""}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                                (e.target as HTMLImageElement).style.visibility =
                                    "hidden";
                            }}
                        ></img>
                        <div className="web-list-main">
                            <div className="web-list-title">
                                {musicItem.title || musicItem.name}
                            </div>
                            <div className="web-list-sub">
                                {[musicItem.artist, musicItem.album]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </div>
                        </div>
                        <div className="web-list-platform">
                            {musicItem.platform}
                        </div>
                        <div className="web-list-duration">
                            {duration ? secondsToDuration(duration) : "--:--"}
                        </div>
                        <button
                            className="web-list-play"
                            onClick={() => props.onPlay(musicItem)}
                        >
                            {t("music_bar.play")}
                        </button>
                        {props.onAddToSheet ? (
                            <button
                                className="web-list-add"
                                onClick={() => props.onAddToSheet(musicItem)}
                            >
                                {t("web.add_to_sheet")}
                            </button>
                        ) : null}
                    </div>
                );
            })}
            {props.hasMore ? (
                <button
                    className="web-load-more"
                    disabled={props.loading}
                    onClick={props.onLoadMore}
                >
                    {props.loading ? t("common.loading") : t("web.load_more")}
                </button>
            ) : null}
        </div>
    );
}
