import { useTranslation } from "react-i18next";

import { PlayerState } from "@/common/constant";
import { secondsToDuration } from "@/common/time-util";
import trackPlayer from "@renderer/core/track-player";
import _trackPlayerStore from "@renderer/core/track-player/store";

export default function PlayerBar() {
    const { t } = useTranslation();

    const currentMusic = _trackPlayerStore.currentMusicStore.useValue();
    const playerState = _trackPlayerStore.playerStateStore.useValue();
    const progress = _trackPlayerStore.progressStore.useValue();
    const volume = _trackPlayerStore.currentVolumeStore.useValue();

    const isPlaying = playerState === PlayerState.Playing;

    const togglePlay = () => {
        if (isPlaying) {
            trackPlayer.pause();
        } else {
            trackPlayer.resume();
        }
    };

    const onSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
        trackPlayer.seekTo(Number(event.target.value));
    };

    const onVolume = (event: React.ChangeEvent<HTMLInputElement>) => {
        trackPlayer.setVolume(Number(event.target.value));
    };

    const duration = progress?.duration;
    const currentTime = progress?.currentTime ?? 0;
    const maxDuration = isFinite(duration) && duration > 0 ? duration : 0;

    return (
        <footer className="web-player">
            <div className="web-player-info">
                {currentMusic ? (
                    <>
                        <img
                            className="web-player-cover"
                            src={currentMusic.artwork || ""}
                            alt=""
                        ></img>
                        <div className="web-player-text">
                            <div className="web-player-title">
                                {currentMusic.title}
                            </div>
                            <div className="web-player-sub">
                                {[currentMusic.artist, currentMusic.album]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="web-player-text">
                        <div className="web-player-title">
                            {t("main.no_playing_music")}
                        </div>
                    </div>
                )}
            </div>

            <div className="web-player-controls">
                <button
                    className="web-player-button"
                    title={t("music_bar.previous_music")}
                    onClick={() => trackPlayer.skipToPrev()}
                >
                    ⏮
                </button>
                <button
                    className="web-player-button web-player-button-main"
                    title={isPlaying ? t("music_bar.pause") : t("music_bar.play")}
                    onClick={togglePlay}
                >
                    {isPlaying ? "⏸" : "▶"}
                </button>
                <button
                    className="web-player-button"
                    title={t("music_bar.next_music")}
                    onClick={() => trackPlayer.skipToNext()}
                >
                    ⏭
                </button>
            </div>

            <div className="web-player-progress">
                <span className="web-player-time">
                    {secondsToDuration(currentTime)}
                </span>
                <input
                    className="web-slider"
                    type="range"
                    min={0}
                    max={maxDuration || 1}
                    step={1}
                    value={Math.min(currentTime, maxDuration || 1)}
                    disabled={!maxDuration}
                    onChange={onSeek}
                ></input>
                <span className="web-player-time">
                    {maxDuration ? secondsToDuration(maxDuration) : "--:--"}
                </span>
            </div>

            <div className="web-player-volume">
                <span>{t("music_bar.mute")}</span>
                <input
                    className="web-slider"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={onVolume}
                ></input>
            </div>
        </footer>
    );
}
