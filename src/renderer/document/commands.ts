/**
 * 播放器命令与状态同步。
 *
 * 桌面版与 Web 版共用这一份：
 *
 * - 桌面版：命令经 message-bus 从主进程/扩展窗口传来
 * - Web 版：命令在页内派发（`src/web/message-bus.ts`）
 *
 * 快捷键、播放条、歌词浮层都挂在这套命令上，
 * 所以两个端的行为才能保持一致。
 */

import { PlayerState, RepeatMode } from "@/common/constant";
import AppConfig from "@shared/app-config/renderer";
import messageBus from "@shared/message-bus/renderer/main";
import { IAppState } from "@shared/message-bus/type";
import { appWindowUtil } from "@shared/utils/renderer";
import MusicDetail from "@renderer/components/MusicDetail";
import { musicDetailShownStore } from "@renderer/components/MusicDetail/store";
import { showModal } from "@renderer/components/Modal";
import { getCurrentPanel, hidePanel, showPanel } from "@renderer/components/Panel";
import MusicSheet from "@renderer/core/music-sheet";
import { addToRecentlyPlaylist } from "@renderer/core/recently-playlist";
import trackPlayer from "@renderer/core/track-player";
import { CurrentTime, PlayerEvents } from "@renderer/core/track-player/enum";
import { getSeekTarget } from "@renderer/core/track-player/seek";
import { readThemeColors } from "@renderer/core/visualization/theme-colors";
import throttle from "lodash.throttle";

/**
 * 静音前的音量。
 * 静音不是「把音量永久设为 0」，取消静音时要还原到静音前的音量，
 * 所以这里记住一份。null 表示当前没有处于静音状态。
 */
let mutedVolume: number | null = null;

/** 设置事件 */
export function setupCommandAndEvents() {
    messageBus.onCommand("SkipToNext", () => {
        trackPlayer.skipToNext();
    });
    messageBus.onCommand("SkipToPrevious", () => {
        trackPlayer.skipToPrev();
    });
    const seekBy = (delta: number) => {
        if (!trackPlayer.currentMusic) {
            return;
        }
        // 切歌后音源还在取，progress 仍是上一首的；此时记下的跳转会被
        // 下一首的 loadedmetadata 套用（pendingSeek），所以直接忽略
        if (trackPlayer.playerState === PlayerState.Buffering) {
            return;
        }
        const { currentTime, duration } = trackPlayer.progress;
        // duration 非有限说明当前没有可用音源（例如播放失败后被重置）
        if (!isFinite(duration)) {
            return;
        }
        trackPlayer.seekTo(getSeekTarget(currentTime, duration, delta));
    };
    messageBus.onCommand("SeekForward", () => {
        seekBy(5);
    });
    messageBus.onCommand("SeekBackward", () => {
        seekBy(-5);
    });
    messageBus.onCommand("SeekForwardLong", () => {
        seekBy(30);
    });
    messageBus.onCommand("SeekBackwardLong", () => {
        seekBy(-30);
    });
    messageBus.onCommand("ToggleMute", () => {
        // 静音不是「音量永远为 0」：记住静音前的音量，取消时还原回去
        if (mutedVolume !== null) {
            trackPlayer.setVolume(mutedVolume);
            mutedVolume = null;
        } else {
            mutedVolume = trackPlayer.volume;
            trackPlayer.setVolume(0);
        }
    });
    messageBus.onCommand("TogglePlayerState", () => {
        if (trackPlayer.playerState === PlayerState.Playing) {
            trackPlayer.pause();
        } else {
            trackPlayer.resume();
        }
    });
    messageBus.onCommand("SetRepeatMode", (mode) => {
        trackPlayer.setRepeatMode(mode);
    });
    messageBus.onCommand("ToggleRepeatMode", () => {
        trackPlayer.toggleRepeatMode();
    });
    messageBus.onCommand("ToggleMusicDetail", () => {
        if (musicDetailShownStore.getValue()) {
            MusicDetail.hide();
        } else {
            MusicDetail.show();
        }
    });
    messageBus.onCommand("TogglePlayList", () => {
        if (getCurrentPanel()?.type === "PlayList") {
            hidePanel();
        } else {
            showPanel("PlayList", {
                coverHeader: musicDetailShownStore.getValue(),
            });
        }
    });
    messageBus.onCommand("ToggleMinimode", () => {
        const isMiniMode = !!AppConfig.getConfig("private.minimode");
        appWindowUtil.setMinimodeWindow(!isMiniMode);
        if (!isMiniMode) {
            appWindowUtil.minMainWindow(true);
        }
    });
    // 搜索类命令都需要当前播放的歌曲，没有就静默返回
    const withCurrentMusic = (handler: (musicItem: IMusic.IMusicItem) => void) => {
        return () => {
            const musicItem = trackPlayer.currentMusic;
            if (!musicItem) {
                return;
            }
            handler(musicItem);
        };
    };
    messageBus.onCommand(
        "SearchFullVersion",
        withCurrentMusic((musicItem) => {
            showModal("MusicAlternatives", { musicItem });
        }),
    );
    messageBus.onCommand(
        "SearchMusicVideo",
        withCurrentMusic((musicItem) => {
            showModal("MusicVideoSearch", { musicItem });
        }),
    );
    messageBus.onCommand(
        "SearchLyric",
        withCurrentMusic((musicItem) => {
            showModal("SearchLyric", { musicItem });
        }),
    );
    messageBus.onCommand(
        "SmartLyric",
        withCurrentMusic((musicItem) => {
            showModal("SmartLyric", { musicItem });
        }),
    );
    messageBus.onCommand(
        "AudioRecognition",
        withCurrentMusic((musicItem) => {
            showModal("AudioRecognition", { musicItem });
        }),
    );
    messageBus.onCommand("VolumeUp", (val = 0.04) => {
        trackPlayer.setVolume(Math.min(1, trackPlayer.volume + val));
    });

    messageBus.onCommand("VolumeDown", (val = 0.04) => {
        trackPlayer.setVolume(Math.max(0, trackPlayer.volume - val));
    });

    messageBus.onCommand("ToggleFavorite", async (item) => {
        const realItem = item || trackPlayer.currentMusic;
        if (MusicSheet.frontend.isFavoriteMusic(realItem)) {
            MusicSheet.frontend.removeMusicFromFavorite(realItem);
        } else {
            MusicSheet.frontend.addMusicToFavorite(realItem);
        }
    });

    messageBus.onCommand("ToggleDesktopLyric", () => {
        const enableDesktopLyric = AppConfig.getConfig("lyric.enableDesktopLyric");
        appWindowUtil.setLyricWindow(!enableDesktopLyric);
        AppConfig.setConfig({
            "lyric.enableDesktopLyric": !enableDesktopLyric,
        });
    });

    messageBus.onCommand("OpenMusicDetailPage", () => {
        MusicDetail.show();
    });

    messageBus.onCommand("ToggleMainWindowVisible", () => {
        appWindowUtil.toggleMainWindowVisible();
    });


    const sendAppStateTo = (from: "main" | number) => {
        const appState: IAppState = {
            repeatMode: trackPlayer.repeatMode || RepeatMode.Queue,
            playerState: trackPlayer.playerState || PlayerState.None,
            musicItem: trackPlayer.currentMusicBasicInfo || null,
            lyricText: trackPlayer.lyric?.currentLrc?.lrc || null,
            parsedLrc: trackPlayer.lyric?.currentLrc || null,
            fullLyric: trackPlayer.lyric?.parser?.getLyricItems() || [],
            progress: trackPlayer.progress?.currentTime || 0,
            duration: trackPlayer.progress?.duration || 0,
            // 可视化窗口是**按需创建**的，它挂载时主窗口早已启动完毕——
            // 若这里不带主题色，它首次打开只会拿到默认配色，
            // 要等用户切一次主题才会跟上。
            themeColors: readThemeColors(),
        };

        messageBus.syncAppState(appState, from);
    };

    messageBus.onCommand("SyncAppState", (_, from) => {
        sendAppStateTo(from);
    });
    sendAppStateTo("main");

    // 状态同步
    trackPlayer.on(PlayerEvents.StateChanged, state => {
        messageBus.syncAppState({
            playerState: state,
        });
    });

    trackPlayer.on(PlayerEvents.RepeatModeChanged, mode => {
        messageBus.syncAppState({
            repeatMode: mode,
        });
    });

    trackPlayer.on(PlayerEvents.CurrentLyricChanged, lyric => {
        messageBus.syncAppState({
            lyricText: lyric?.lrc,
            parsedLrc: lyric,
        });
    });

    trackPlayer.on(PlayerEvents.LyricChanged, lyric => {
        messageBus.syncAppState({
            fullLyric: lyric?.getLyricItems?.() || [],
        });
    });

    const progressChangedHandler = throttle((currentTime: CurrentTime) => {
        messageBus.syncAppState({
            progress: currentTime?.currentTime || 0,
            duration: currentTime.duration || 0,
        });
    }, 800);

    trackPlayer.on(PlayerEvents.ProgressChanged, progressChangedHandler);

    // 最近播放
    trackPlayer.on(PlayerEvents.MusicChanged, (musicItem) => {
        messageBus.syncAppState({
            musicItem,
            lyricText: null,
            fullLyric: [],
            parsedLrc: null,
            progress: 0,
            duration: 0,
        });
        addToRecentlyPlaylist(musicItem);
    });
}
