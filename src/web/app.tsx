import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import PluginManager, {
    useSupportedPlugin,
} from "@shared/plugin-manager/renderer";
import trackPlayer from "@renderer/core/track-player";
import MusicSheet from "@renderer/core/music-sheet";

import MusicList from "./components/MusicList";
import PlayerBar from "./components/PlayerBar";
import SearchBar from "./components/SearchBar";
import SheetPanel from "./components/SheetPanel";

export default function App() {
    const { t } = useTranslation();

    const searchPlugins = useSupportedPlugin("search");
    const [platform, setPlatform] = useState<string>("");
    const [keyword, setKeyword] = useState("");
    const [results, setResults] = useState<IMusic.IMusicItem[]>([]);
    const [searching, setSearching] = useState(false);
    const [isEnd, setIsEnd] = useState(false);
    const [page, setPage] = useState(1);

    /** 当前选中的歌单，搜索结果「加入歌单」往这里加 */
    const [sheetId, setSheetId] = useState("");
    const allSheets = MusicSheet.frontend.useAllSheets();

    /** 当前这次搜索的关键词，用来丢弃过时响应 */
    const queryRef = useRef("");

    // 插件还没加载出来时，先默认用第一个支持搜索的
    useEffect(() => {
        if (!platform && searchPlugins.length) {
            setPlatform(searchPlugins[0].platform ?? "");
        }
    }, [searchPlugins, platform]);

    const doSearch = useCallback(
        async (query: string, targetPage: number, append: boolean) => {
            const plugins = platform
                ? searchPlugins.filter((it) => it.platform === platform)
                : searchPlugins;
            if (!query.trim() || !plugins.length) {
                return;
            }

            queryRef.current = query;
            setSearching(true);
            try {
                const responses = await Promise.all(
                    plugins.map((plugin) =>
                        PluginManager.callPluginDelegateMethod(
                            plugin,
                            "search",
                            query,
                            targetPage,
                            "music" as IMedia.SupportMediaType,
                        ).catch(() => null),
                    ),
                );
                // 搜索期间又换了关键词，这次结果作废
                if (queryRef.current !== query) {
                    return;
                }
                const merged: IMusic.IMusicItem[] = [];
                for (const response of responses) {
                    if (response?.data?.length) {
                        merged.push(...response.data);
                    }
                }
                setResults((prev) => (append ? [...prev, ...merged] : merged));
                setPage(targetPage);
                setIsEnd(responses.every((it) => it?.isEnd !== false));
            } catch (e: any) {
                toast.error(`${t("search.failed") ?? "搜索失败"}：${e?.message ?? e}`);
            } finally {
                setSearching(false);
            }
        },
        [platform, searchPlugins, t],
    );

    const onSearch = useCallback(
        (query: string) => {
            setResults([]);
            setIsEnd(false);
            doSearch(query, 1, false);
        },
        [doSearch],
    );

    const onLoadMore = useCallback(() => {
        if (searching || isEnd) {
            return;
        }
        doSearch(queryRef.current, page + 1, true);
    }, [doSearch, isEnd, page, searching]);

    const onPlay = useCallback(
        (musicItem: IMusic.IMusicItem) => {
            trackPlayer
                .playMusicWithReplaceQueue(results, musicItem)
                .catch((e: any) => {
                    toast.error(`${t("playback.play_failed") ?? "播放失败"}：${e?.message ?? e}`);
                });
        },
        [results, t],
    );

    /**
     * 播放歌单里的歌。
     *
     * 整个歌单作为播放队列，这样上一首/下一首就在歌单内循环。
     */
    const onPlaySheet = useCallback(
        (
            musicList: IMusic.IMusicItem[],
            musicItem?: IMusic.IMusicItem,
        ) => {
            trackPlayer
                .playMusicWithReplaceQueue(musicList, musicItem)
                .catch((e: any) => {
                    toast.error(`${t("playback.play_failed") ?? "播放失败"}：${e?.message ?? e}`);
                });
        },
        [t],
    );

    const onAddToSheet = useCallback(
        async (musicItem: IMusic.IMusicItem) => {
            if (!sheetId) {
                toast.error(t("web.no_sheet_selected"));
                return;
            }
            try {
                await MusicSheet.frontend.addMusicToSheet(musicItem, sheetId);
                toast.success(
                    t("web.added_to_sheet", {
                        sheet:
                            allSheets.find((it) => it.id === sheetId)?.title ?? "",
                    }),
                );
            } catch (e: any) {
                toast.error(`${t("web.add_to_sheet")}：${e?.message ?? e}`);
            }
        },
        [allSheets, sheetId, t],
    );

    const pluginOptions = useMemo(
        () =>
            searchPlugins.map((it) => ({
                platform: it.platform ?? "",
                name: it.displayName || it.platform || "",
            })),
        [searchPlugins],
    );

    return (
        <div className="web-app">
            <header className="web-header">
                <div className="web-brand">MusicFree Web</div>
                <SearchBar
                    keyword={keyword}
                    onKeywordChange={setKeyword}
                    onSearch={onSearch}
                    searching={searching}
                ></SearchBar>
                <select
                    className="web-select"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value)}
                >
                    {pluginOptions.map((it) => (
                        <option key={it.platform} value={it.platform}>
                            {it.name}
                        </option>
                    ))}
                </select>
            </header>

            <div className="web-main">
                <SheetPanel
                    sheetId={sheetId}
                    onSelect={setSheetId}
                    onPlay={onPlaySheet}
                ></SheetPanel>

                <main className="web-body">
                    <MusicList
                        musicList={results}
                        onPlay={onPlay}
                        onAddToSheet={onAddToSheet}
                        onLoadMore={onLoadMore}
                        loading={searching}
                        hasMore={!isEnd}
                    ></MusicList>
                </main>
            </div>

            <PlayerBar></PlayerBar>
        </div>
    );
}
