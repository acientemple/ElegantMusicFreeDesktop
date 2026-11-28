import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import MusicSheet from "@renderer/core/music-sheet";
import defaultSheet from "@renderer/core/music-sheet/common/default-sheet";
import { RequestStateCode } from "@/common/constant";
import { secondsToDuration } from "@/common/time-util";
import { normalizeDuration } from "@/common/duration-util";

interface IProps {
    /** 当前选中的歌单 id */
    sheetId: string;
    onSelect: (sheetId: string) => void;
    /** 播放歌单里的歌：整个歌单作为播放队列 */
    onPlay: (
        musicList: IMusic.IMusicItem[],
        musicItem?: IMusic.IMusicItem,
    ) => void;
}

/**
 * 我的歌单。
 *
 * 数据来自服务端（阶段 2 之后不再存浏览器 IndexedDB），
 * 这里只是把仓储层的结果摆出来。
 */
export default function SheetPanel(props: IProps) {
    const { t } = useTranslation();
    const sheets = MusicSheet.frontend.useAllSheets();
    const [draft, setDraft] = useState("");
    const [sheetItem, pendingState] = MusicSheet.frontend.useMusicSheet(
        props.sheetId,
    );

    // 还没选歌单时，默认选第一个（服务端保证默认歌单排最前）
    useEffect(() => {
        if (!props.sheetId && sheets.length) {
            props.onSelect(sheets[0].id);
        }
    }, [props, sheets]);

    const onCreate = async () => {
        const title = draft.trim();
        if (!title) {
            return;
        }
        try {
            const created = await MusicSheet.frontend.addSheet(title);
            setDraft("");
            if (created) {
                props.onSelect(created.id);
            }
        } catch (e) {
            toast.error(`${t("side_bar.create_local_sheet")}：${(e as Error)?.message ?? e}`);
        }
    };

    const onRemove = async (musicItem: IMusic.IMusicItem) => {
        await MusicSheet.frontend.removeMusicFromSheet(
            musicItem,
            props.sheetId,
        );
    };

    const musicList = sheetItem?.musicList ?? [];

    /** 播放某一首：整个歌单当队列，从这一首开始 */
    const onPlaySong = useCallback(
        (musicItem: IMusic.IMusicItem) => {
            props.onPlay(musicList, musicItem);
        },
        [musicList, props],
    );

    /** 播放全部 */
    const onPlayAll = useCallback(() => {
        if (!musicList.length) {
            return;
        }
        props.onPlay(musicList, musicList[0]);
    }, [musicList, props]);

    return (
        <aside className="web-sheets">
            <div className="web-sheets-title">{t("side_bar.my_sheets")}</div>
            <div className="web-sheets-list">
                {sheets.map((sheet) => (
                    <div
                        key={sheet.id}
                        className={`web-sheet-item${
                            sheet.id === props.sheetId ? " active" : ""
                        }`}
                        onClick={() => props.onSelect(sheet.id)}
                    >
                        <span className="web-sheet-name">
                            {/* 默认歌单在服务端可能没有名字（老库），这里补上 */}
                            {sheet.id === defaultSheet.id && !sheet.title
                                ? t("media.default_favorite_sheet_name")
                                : sheet.title}
                        </span>
                        <span className="web-sheet-count">
                            {(sheet.musicList ?? []).length}
                        </span>
                    </div>
                ))}
            </div>
            <div className="web-sheets-create">
                <input
                    className="web-sheet-input"
                    value={draft}
                    placeholder={t("side_bar.create_local_sheet")}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            onCreate();
                        }
                    }}
                ></input>
                <button className="web-sheet-add" onClick={onCreate}>
                    {t("common.add")}
                </button>
            </div>

            {sheetItem && pendingState === RequestStateCode.FINISHED ? (
                <div className="web-sheet-detail">
                    <div className="web-sheet-detail-head">
                        <div className="web-sheet-detail-title">
                            {sheetItem.title}
                        </div>
                        <button
                            className="web-sheet-play-all"
                            disabled={!musicList.length}
                            onClick={onPlayAll}
                        >
                            {t("web.play_all")}
                        </button>
                    </div>
                    {musicList.length ? (
                        musicList.map((musicItem, index) => {
                            const duration = normalizeDuration(
                                musicItem.duration,
                            );
                            return (
                                <div
                                    className="web-sheet-song"
                                    key={`${musicItem.platform}-${musicItem.id}-${index}`}
                                    onDoubleClick={() => onPlaySong(musicItem)}
                                >
                                    <button
                                        className="web-sheet-song-play"
                                        title={t("music_bar.play")}
                                        onClick={() => onPlaySong(musicItem)}
                                    >
                                        ▶
                                    </button>
                                    <span className="web-sheet-song-title">
                                        {musicItem.title}
                                    </span>
                                    <span className="web-sheet-song-artist">
                                        {musicItem.artist}
                                    </span>
                                    <span className="web-sheet-song-duration">
                                        {duration
                                            ? secondsToDuration(duration)
                                            : "--:--"}
                                    </span>
                                    <button
                                        className="web-sheet-song-remove"
                                        onClick={() => onRemove(musicItem)}
                                    >
                                        ×
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <div className="web-sheet-empty">
                            {t("empty.hint_empty")}
                        </div>
                    )}
                </div>
            ) : null}
        </aside>
    );
}
