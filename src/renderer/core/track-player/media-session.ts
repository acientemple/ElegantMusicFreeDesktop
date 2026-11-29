/**
 * MediaSession：锁屏 / 控制中心 / 耳机按键上的播放控制。
 *
 * 浏览器的 MediaSession 是原生能力（iOS Safari 15+、Chromium 都有），
 * 桌面版（Electron / Chromium）同样能用——不需要自己实现一套。
 *
 * 两个坑：
 *
 * 1. **不支持的动作会抛 `NotSupportedError`**。
 *    iOS Safari 只认 `play` / `pause` / `nexttrack` / `previoustrack`，
 *    `seekto` / `seekbackward` / `seekforward` 会抛。
 *    所以每个动作单独 try/catch——不能一锅端，
 *    否则一个不支持就把同一批里其他能用的也搭进去。
 *
 * 2. **没有 `navigator.mediaSession` 的环境**（老浏览器、部分 WebView）
 *    要能安静跳过，不能让播放器起不来。
 */

/** 支持的动作 */
export type MediaSessionActionName =
    | "play"
    | "pause"
    | "stop"
    | "nexttrack"
    | "previoustrack"
    | "seekbackward"
    | "seekforward"
    | "seekto";

/** 播放状态 */
export type MediaSessionPlaybackState = "none" | "paused" | "playing";

export interface IMediaSessionHandlers {
    play?: () => void;
    pause?: () => void;
    stop?: () => void;
    nexttrack?: () => void;
    previoustrack?: () => void;
    /** 快退，单位秒 */
    seekbackward?: (seekOffset: number) => void;
    /** 快进，单位秒 */
    seekforward?: (seekOffset: number) => void;
    /** 跳到指定位置，单位秒 */
    seekto?: (seekTime: number) => void;
}

/** 当前环境有没有 MediaSession */
export function hasMediaSession(): boolean {
    return (
        typeof navigator !== "undefined" &&
        typeof navigator.mediaSession !== "undefined" &&
        navigator.mediaSession !== null
    );
}

/**
 * 注册锁屏 / 控制中心的操作回调。
 *
 * 每个动作单独 try/catch：不支持的动作直接跳过，
 * 不影响同一批里其他能用的动作。
 */
export function setupMediaSessionHandlers(
    handlers: IMediaSessionHandlers,
): void {
    if (!hasMediaSession()) {
        return;
    }
    const session = navigator.mediaSession;

    const register = (
        action: MediaSessionActionName,
        handler?: (details: any) => void,
    ) => {
        if (!handler) {
            return;
        }
        try {
            (session.setActionHandler as any)(action, handler);
        } catch {
            // 这个浏览器不支持该动作（iOS Safari 就不支持 seekto 一类）
        }
    };

    register("play", () => handlers.play?.());
    register("pause", () => handlers.pause?.());
    register("stop", () => handlers.stop?.());
    register("nexttrack", () => handlers.nexttrack?.());
    register("previoustrack", () => handlers.previoustrack?.());
    register("seekbackward", (details) =>
        handlers.seekbackward?.(details?.seekOffset ?? 10),
    );
    register("seekforward", (details) =>
        handlers.seekforward?.(details?.seekOffset ?? 10),
    );
    register("seekto", (details) => handlers.seekto?.(details?.seekTime ?? 0));
}

/** 设置播放状态（锁屏上的播放/暂停图标） */
export function setMediaSessionPlaybackState(
    state: MediaSessionPlaybackState,
): void {
    if (!hasMediaSession()) {
        return;
    }
    try {
        navigator.mediaSession.playbackState = state;
    } catch {
        // 忽略
    }
}

/**
 * 设置曲目信息（锁屏上显示的标题 / 作者 / 封面）。
 *
 * `artwork` 的 `src` 必须是**绝对地址**——相对路径在 iOS 上取不到图，
 * 锁屏就显示成空白。统一在这里补全。
 */
export function setMediaSessionMetadata(
    title: string,
    artist?: string | null,
    album?: string | null,
    artwork?: string | null,
): void {
    if (!hasMediaSession() || typeof MediaMetadata === "undefined") {
        return;
    }
    try {
        const artworkUrl = artwork ? toAbsoluteMediaUrl(artwork) : null;
        navigator.mediaSession.metadata = new MediaMetadata({
            title,
            artist: artist ?? "",
            album: album ?? "",
            artwork: artworkUrl
                ? [
                    {
                        src: artworkUrl,
                        type: guessImageType(artworkUrl),
                    },
                ]
                : [],
        });
    } catch {
        // 忽略
    }
}

/**
 * 从图片地址猜 MIME 类型。
 *
 * `MediaMetadata` 的 artwork 带 `type` 时，系统可以少做一次类型嗅探，
 * 锁屏封面的解码更快。猜不出来就不给这个字段（规范里它是可选的）。
 */
function guessImageType(url: string): string | undefined {
    const path = url.split(/[?#]/)[0]?.toLowerCase() ?? "";
    if (path.endsWith(".png")) {
        return "image/png";
    }
    if (path.endsWith(".webp")) {
        return "image/webp";
    }
    if (path.endsWith(".gif")) {
        return "image/gif";
    }
    if (path.endsWith(".jpg") || path.endsWith(".jpeg")) {
        return "image/jpeg";
    }
    return undefined;
}

/** 清空曲目信息 */
export function clearMediaSessionMetadata(): void {
    if (!hasMediaSession()) {
        return;
    }
    try {
        navigator.mediaSession.metadata = null;
    } catch {
        // 忽略
    }
}

/**
 * 同步播放进度。
 *
 * 有这个才能在锁屏上看到进度条、拖动进度（`seekto` 回调）。
 * 不支持 `setPositionState` 的浏览器会抛异常，忽略即可。
 */
export function updateMediaSessionPosition(
    duration: number,
    position: number,
    playbackRate = 1,
): void {
    if (!hasMediaSession()) {
        return;
    }
    if (!isFinite(duration) || duration <= 0) {
        return;
    }
    try {
        navigator.mediaSession.setPositionState({
            duration,
            playbackRate: playbackRate > 0 ? playbackRate : 1,
            position: Math.min(Math.max(position, 0), duration),
        });
    } catch {
        // 忽略
    }
}

/**
 * 把相对地址补成绝对地址。
 *
 * webpack 打包出来的图片地址是 `/static/media/xxx.jpg` 这种相对根路径，
 * 而 `MediaMetadata` 只认绝对地址。
 */
export function toAbsoluteMediaUrl(url: string): string {
    if (!url) {
        return url;
    }
    try {
        return new URL(url, window.location.href).href;
    } catch {
        return url;
    }
}
