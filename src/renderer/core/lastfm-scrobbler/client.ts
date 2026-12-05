/**
 * Last.fm 2.0 API 客户端。
 *
 * 刻意只依赖同目录的 pure.ts（零别名、零 DOM、零 electron），
 * 把「发请求」和「算 MD5」都做成注入依赖：
 * - 生产环境由 index.ts 注入 axios（form-urlencoded）与 crypto-js；
 * - 单测注入 mock，可完整验证参数表与 api_sig，不需要真实网络/凭据。
 *
 * 所有写操作（scrobble / updateNowPlaying）都要求已连接（session key）。
 */

import {
    buildGetSessionParams,
    buildGetTokenParams,
    buildNowPlayingParams,
    buildScrobbleParams,
    buildSignatureString,
    LASTFM_API_URL,
    parseApiError,
    parseSessionResponse,
    parseTokenResponse,
    type ITrackIdentity,
} from "./pure.ts";

/** 注入的运行环境 */
export interface ILastFmClientDeps {
    /** POST form-urlencoded，返回解析后的 JSON */
    postForm: (
        url: string,
        params: Record<string, string>,
    ) => Promise<unknown>;
    /** 32 位小写 hex 的 MD5 */
    md5: (input: string) => string;
}

export interface ILastFmCredentials {
    apiKey: string;
    apiSecret: string;
}

export interface ILastFmSession {
    key: string;
    name: string;
}

/** 网络或 API 层错误，统一成带上下文的 Error，便于 toast 展示 */
export class LastFmError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "LastFmError";
    }
}

/** 给参数表补上 api_sig（format 不参与签名，见 pure.ts） */
export function signParams(
    params: Record<string, string>,
    apiSecret: string,
    md5: (input: string) => string,
): Record<string, string> {
    return {
        ...params,
        api_sig: md5(buildSignatureString(params, apiSecret)),
    };
}

/** 发一次签名 POST，并统一处理 Last.fm 的 { error, message } 响应 */
async function call(
    deps: ILastFmClientDeps,
    params: Record<string, string>,
    apiSecret: string,
): Promise<unknown> {
    let raw: unknown;
    try {
        raw = await deps.postForm(
            LASTFM_API_URL,
            signParams(params, apiSecret, deps.md5),
        );
    } catch (e) {
        throw new LastFmError(
            `Last.fm 请求失败：${(e as Error)?.message ?? String(e)}`,
        );
    }
    const apiError = parseApiError(raw);
    if (apiError) {
        throw new LastFmError(apiError);
    }
    return raw;
}

export interface ILastFmClient {
    getToken(credentials: ILastFmCredentials): Promise<string>;
    getSession(
        credentials: ILastFmCredentials,
        token: string,
    ): Promise<ILastFmSession>;
    updateNowPlaying(
        credentials: ILastFmCredentials,
        sessionKey: string,
        track: ITrackIdentity,
    ): Promise<void>;
    scrobble(
        credentials: ILastFmCredentials,
        sessionKey: string,
        track: ITrackIdentity,
        timestamp: number,
        duration: number,
    ): Promise<void>;
}

/** 工厂：所有网络行为由 deps 决定，本函数无副作用 */
export function createLastFmClient(
    deps: ILastFmClientDeps,
): ILastFmClient {
    return {
        async getToken({ apiKey, apiSecret }) {
            const raw = await call(
                deps,
                buildGetTokenParams(apiKey),
                apiSecret,
            );
            const token = parseTokenResponse(raw);
            if (!token) {
                throw new LastFmError("auth.getToken 未返回 token");
            }
            return token;
        },

        async getSession({ apiKey, apiSecret }, token) {
            const raw = await call(
                deps,
                buildGetSessionParams(apiKey, token),
                apiSecret,
            );
            const session = parseSessionResponse(raw);
            if (!session) {
                throw new LastFmError("auth.getSession 未返回 session key");
            }
            return session;
        },

        async updateNowPlaying({ apiKey, apiSecret }, sessionKey, track) {
            await call(
                deps,
                buildNowPlayingParams(track, apiKey, sessionKey),
                apiSecret,
            );
        },

        async scrobble(
            { apiKey, apiSecret },
            sessionKey,
            track,
            timestamp,
            duration,
        ) {
            await call(
                deps,
                buildScrobbleParams(
                    track,
                    timestamp,
                    duration,
                    apiKey,
                    sessionKey,
                ),
                apiSecret,
            );
        },
    };
}
