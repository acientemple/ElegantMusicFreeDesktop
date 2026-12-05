/**
 * Last.fm scrobble 的零依赖纯逻辑层。
 *
 * 只做「输入 → 输出」的判定，不碰 DOM / window / 别名 / 网络 / 音频：
 * - Last.fm 2.0 的 api_sig 待签名串、四个方法的参数表、响应解析；
 * - scrobble 官方阈值（>30s 且播放 ≥ min(时长/2, 240s)）；
 * - 播放会话状态机（切歌 / 播放状态 / 进度增量 / 去重 / flush）。
 *
 * MD5 不在这里做（crypto 属依赖），由 client.ts 注入 md5() 完成。
 * 所有时间单位统一为「秒」；timestamp 为 UNIX 秒。
 */

/** Last.fm API 端点（POST form-urlencoded） */
export const LASTFM_API_URL = "https://ws.audioscrobbler.com/2.0/";

/** 桌面授权页（api_key + token） */
export const LASTFM_AUTH_URL = "https://www.last.fm/api/auth/";

/** 用户申请 API Key/Secret 的入口，仅用于设置页提示文案，不参与逻辑 */
export const LASTFM_API_ACCOUNT_URL = "https://www.last.fm/api/account/create";

/** 时长不超过 30 秒的曲目不 scrobble（Last.fm 官方规则） */
export const MIN_TRACK_DURATION_SECONDS = 30;

/** 播放满 4 分钟即可 scrobble（与「时长一半」取较早者） */
export const MAX_SCROBBLE_WAIT_SECONDS = 240;

/** 单次进度增量的可信上限；超过判为 seek / 跳变，不计入有效播放 */
export const MAX_PROGRESS_DELTA_SECONDS = 2;

/** 参与签名时不包含的三个参数（Last.fm 2.0 规定） */
export const SIGNATURE_EXCLUDED_KEYS = ["format", "callback", "api_sig"] as const;

/** 曲目标识：artist + title 决定「是不是同一首」 */
export interface ITrackIdentity {
    artist: string;
    title: string;
    album?: string;
    /** 曲目时长（秒），未知为 undefined */
    duration?: number;
}

/** 用户凭据与开关（AppConfig 的投影，纯数据结构） */
export interface ILastFmConfig {
    enabled?: boolean | null;
    apiKey?: string | null;
    apiSecret?: string | null;
    sessionKey?: string | null;
    username?: string | null;
}

/** 播放会话状态 */
export interface IScrobbleSession {
    /** 当前跟踪的曲目；null 表示无 */
    track: ITrackIdentity | null;
    /** 开始播放的 UNIX 秒，用作 scrobble 的 timestamp */
    startedAt: number;
    /** 累计有效播放秒数 */
    playedSeconds: number;
    /** 上一拍进度位置（秒），用于算增量 */
    lastPosition: number;
    /** 最近一次已知的曲目时长（秒） */
    duration: number;
    /** 是否已上报 now playing */
    nowPlayingSent: boolean;
    /** 是否已提交 scrobble（每首只提交一次） */
    scrobbled: boolean;
    /** 当前是否处于播放态（暂停时不累计） */
    playing: boolean;
}

/** 驱动状态机的事件（全部由 trackPlayer 的公开事件投影而来） */
export type IScrobbleEvent =
    | { type: "music-changed"; track: ITrackIdentity | null; now: number }
    | { type: "state-changed"; playing: boolean }
    | { type: "progress"; currentTime: number; duration: number };

/** 状态机产出的待执行动作（由 client 消费） */
export type IScrobbleAction =
    | { type: "now-playing"; track: ITrackIdentity }
    | {
        type: "scrobble";
        track: ITrackIdentity;
        timestamp: number;
        duration: number;
    };

export interface IAdvanceResult {
    state: IScrobbleSession;
    actions: IScrobbleAction[];
}

/** 空会话 */
export function createEmptySession(): IScrobbleSession {
    return {
        track: null,
        startedAt: 0,
        playedSeconds: 0,
        lastPosition: 0,
        duration: 0,
        nowPlayingSent: false,
        scrobbled: false,
        playing: false,
    };
}

/** 同一首歌的判定：artist + title 完全相同即视为同一首 */
export function isSameTrack(
    a: ITrackIdentity | null,
    b: ITrackIdentity | null,
): boolean {
    if (!a || !b) {
        return a === b;
    }
    return a.artist === b.artist && a.title === b.title;
}

/**
 * 归一化曲目信息：空 artist/title 视为不可上报；duration 只接受有限正数。
 * 不做任何字符串清洗（元数据原样上报，见设计文档 §7）。
 */
export function normalizeTrack(raw: {
    artist?: unknown;
    title?: unknown;
    album?: unknown;
    duration?: unknown;
} | null): ITrackIdentity | null {
    if (!raw) {
        return null;
    }
    const artist = typeof raw.artist === "string" ? raw.artist.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!artist || !title) {
        return null;
    }
    const album = typeof raw.album === "string" ? raw.album.trim() : "";
    const duration =
        typeof raw.duration === "number" && Number.isFinite(raw.duration) && raw.duration > 0
            ? raw.duration
            : undefined;
    return {
        artist,
        title,
        ...(album ? { album } : {}),
        ...(duration !== undefined ? { duration } : {}),
    };
}

/** 配置是否齐备且启用（缺任一项就完全不发请求） */
export function isConfigReady(config: ILastFmConfig): boolean {
    return Boolean(
        config.enabled &&
            config.apiKey &&
            config.apiSecret &&
            config.sessionKey,
    );
}

/** 授权页 URL（api_key 与 token 做 URL 编码） */
export function buildAuthUrl(apiKey: string, token: string): string {
    return `${LASTFM_AUTH_URL}?api_key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(token)}`;
}

/**
 * api_sig 的待签名串：
 * 参数按 key 字典序排列，逐项拼 "key" + "value"，末尾追加 secret。
 * 排除 format / callback / api_sig，以及值为 undefined / 空串的可选参数。
 * 返回的是给 MD5 的输入，不是签名本身。
 */
export function buildSignatureString(
    params: Record<string, string | number | undefined | null>,
    secret: string,
): string {
    const keys = Object.keys(params)
        .filter((key) => {
            if ((SIGNATURE_EXCLUDED_KEYS as readonly string[]).includes(key)) {
                return false;
            }
            const value = params[key];
            return value !== undefined && value !== null && value !== "";
        })
        .sort();
    let payload = "";
    for (const key of keys) {
        payload += key + String(params[key]);
    }
    return payload + secret;
}

/** auth.getToken 的参数表（不含 api_sig） */
export function buildGetTokenParams(apiKey: string): Record<string, string> {
    return {
        method: "auth.getToken",
        api_key: apiKey,
        format: "json",
    };
}

/** auth.getSession 的参数表（不含 api_sig） */
export function buildGetSessionParams(
    apiKey: string,
    token: string,
): Record<string, string> {
    return {
        method: "auth.getSession",
        api_key: apiKey,
        token,
        format: "json",
    };
}

/** track.updateNowPlaying 的参数表（不含 api_sig） */
export function buildNowPlayingParams(
    track: ITrackIdentity,
    apiKey: string,
    sessionKey: string,
): Record<string, string> {
    const params: Record<string, string> = {
        method: "track.updateNowPlaying",
        artist: track.artist,
        track: track.title,
        api_key: apiKey,
        sk: sessionKey,
        format: "json",
    };
    if (track.album) {
        params.album = track.album;
    }
    if (track.duration !== undefined && track.duration > 0) {
        params.duration = String(Math.round(track.duration));
    }
    return params;
}

/** track.scrobble 的参数表（不含 api_sig）；timestamp 为开始播放的 UNIX 秒 */
export function buildScrobbleParams(
    track: ITrackIdentity,
    timestamp: number,
    duration: number,
    apiKey: string,
    sessionKey: string,
): Record<string, string> {
    const params: Record<string, string> = {
        method: "track.scrobble",
        "artist[0]": track.artist,
        "track[0]": track.title,
        "timestamp[0]": String(Math.floor(timestamp)),
        api_key: apiKey,
        sk: sessionKey,
        format: "json",
    };
    if (track.album) {
        params["album[0]"] = track.album;
    }
    if (Number.isFinite(duration) && duration > 0) {
        params["duration[0]"] = String(Math.round(duration));
    }
    return params;
}

/** 从 JSON 响应里取 token；失败返回 null */
export function parseTokenResponse(raw: unknown): string | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const token = (raw as Record<string, unknown>).token;
    return typeof token === "string" && token.length > 0 ? token : null;
}

/** 从 auth.getSession 响应里取 session key 与用户名 */
export function parseSessionResponse(
    raw: unknown,
): { key: string; name: string } | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const session = (raw as Record<string, unknown>).session;
    if (!session || typeof session !== "object") {
        return null;
    }
    const obj = session as Record<string, unknown>;
    const key = typeof obj.key === "string" ? obj.key : "";
    if (!key) {
        return null;
    }
    return {
        key,
        name: typeof obj.name === "string" ? obj.name : "",
    };
}

/** Last.fm 错误响应形如 { error: 9, message: "Invalid session key" } */
export function parseApiError(raw: unknown): string | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const obj = raw as Record<string, unknown>;
    if (obj.error === undefined || obj.error === null) {
        return null;
    }
    const message = typeof obj.message === "string" ? obj.message : "";
    return message || `Last.fm error ${String(obj.error)}`;
}

/**
 * 是否达到 scrobble 阈值（Last.fm 官方规则）：
 * 时长 > 30s，且已播放 ≥ min(时长/2, 240s)。
 */
export function shouldScrobble(duration: number, playedSeconds: number): boolean {
    if (!Number.isFinite(duration) || duration <= MIN_TRACK_DURATION_SECONDS) {
        return false;
    }
    const threshold = Math.min(duration / 2, MAX_SCROBBLE_WAIT_SECONDS);
    return playedSeconds >= threshold;
}

/** 把当前会话转换成 scrobble 动作（调用方需保证 !scrobbled） */
function scrobbleAction(session: IScrobbleSession): IScrobbleAction {
    return {
        type: "scrobble",
        track: session.track as ITrackIdentity,
        timestamp: session.startedAt,
        duration: session.duration,
    };
}

/**
 * 状态机推进：纯函数，返回新状态与待执行动作。
 *
 * - 切歌：先 flush 上一首（若已达标但未提交），再为新曲目建会话并产出 now-playing；
 * - 同一首歌重复触发：忽略，避免重复上报；
 * - 播放状态变化：只切换 playing 标记；
 * - 进度：仅在 playing 且增量 ∈ (0, 2] 时累计，跳变只更新基准；达标即产出一次 scrobble。
 */
export function advance(
    state: IScrobbleSession,
    event: IScrobbleEvent,
): IAdvanceResult {
    switch (event.type) {
        case "music-changed": {
            const actions: IScrobbleAction[] = [];
            if (
                state.track &&
                !state.scrobbled &&
                shouldScrobble(state.duration, state.playedSeconds)
            ) {
                actions.push(scrobbleAction(state));
            }
            if (!event.track) {
                return { state: createEmptySession(), actions };
            }
            if (isSameTrack(state.track, event.track) && state.nowPlayingSent) {
                // 同一首歌重复触发（换源/重复 emit）：保留会话，不重复上报
                return { state, actions };
            }
            const next: IScrobbleSession = {
                track: event.track,
                startedAt: Math.floor(event.now),
                playedSeconds: 0,
                lastPosition: 0,
                duration: event.track.duration ?? 0,
                nowPlayingSent: true,
                scrobbled: false,
                playing: state.playing,
            };
            actions.push({ type: "now-playing", track: event.track });
            return { state: next, actions };
        }
        case "state-changed": {
            if (state.playing === event.playing) {
                return { state, actions: [] };
            }
            return { state: { ...state, playing: event.playing }, actions: [] };
        }
        case "progress": {
            if (!state.track) {
                return { state, actions: [] };
            }
            const delta = event.currentTime - state.lastPosition;
            const counted =
                state.playing && delta > 0 && delta <= MAX_PROGRESS_DELTA_SECONDS
                    ? delta
                    : 0;
            const duration =
                Number.isFinite(event.duration) && event.duration > 0
                    ? event.duration
                    : state.duration;
            const playedSeconds = state.playedSeconds + counted;
            const next: IScrobbleSession = {
                ...state,
                lastPosition: event.currentTime,
                duration,
                playedSeconds,
            };
            if (
                !state.scrobbled &&
                shouldScrobble(duration, playedSeconds)
            ) {
                return {
                    state: { ...next, scrobbled: true },
                    actions: [scrobbleAction(next)],
                };
            }
            return { state: next, actions: [] };
        }
        default:
            return { state, actions: [] };
    }
}
