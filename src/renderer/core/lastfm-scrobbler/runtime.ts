/**
 * Last.fm scrobble 的运行时编排（可注入、零别名依赖）。
 *
 * 只负责「订阅播放器事件 → 驱动 pure.ts 状态机 → 把动作交给 client」，
 * 以及桌面授权三段式（getToken → 外部浏览器 → getSession）。
 * 真实外设（AppConfig / trackPlayer / axios / crypto-js / shell）由 index.ts 装配。
 *
 * 不碰音频链路：全程没有任何 audio / AudioContext / captureStream / crossOrigin。
 */

import {
    advance,
    buildAuthUrl,
    createEmptySession,
    isConfigReady,
    normalizeTrack,
    type ILastFmConfig,
    type IScrobbleEvent,
    type IScrobbleSession,
    type ITrackIdentity,
} from "./pure.ts";
import type {
    ILastFmClient,
    ILastFmCredentials,
} from "./client.ts";

/** 播放器事件在装配层被归一化后的形状（避免 runtime 依赖项目类型） */
export interface IRawTrack {
    artist?: unknown;
    title?: unknown;
    album?: unknown;
    duration?: unknown;
}

/** UI 可见的运行时状态 */
export interface IRuntimePhase {
    phase: "disconnected" | "awaiting-authorization" | "connected";
    username: string;
    busy: boolean;
    lastError: string;
}

export function initialPhase(config: ILastFmConfig): IRuntimePhase {
    return {
        phase: config.sessionKey ? "connected" : "disconnected",
        username: config.username ?? "",
        busy: false,
        lastError: "",
    };
}

/** 注入的外设集合；全部由 index.ts 提供真实实现，测试里给 mock */
export interface IScrobbleRuntimeDeps {
    onMusicChanged(cb: (raw: IRawTrack | null) => void): () => void;
    onStateChanged(cb: (playing: boolean) => void): () => void;
    onProgress(
        cb: (currentTime: number, duration: number) => void,
    ): () => void;
    onConfigUpdate(cb: () => void): () => void;
    getConfig(): ILastFmConfig;
    getCredentials(): ILastFmCredentials;
    setConfig(patch: Record<string, unknown>): void;
    /** 当前播放快照，用于「刚启用」时补发 now playing */
    getSnapshot(): { raw: IRawTrack | null; playing: boolean };
    client: ILastFmClient;
    openExternal(url: string): void;
    /** 毫秒时间戳 */
    now(): number;
    onPhaseChange(phase: IRuntimePhase): void;
}

export interface IScrobbleRuntime {
    /** 订阅播放器事件与配置变化；幂等，重复调用无副作用 */
    start(): void;
    /** 解绑所有订阅（测试/热卸载用） */
    stop(): void;
    /** 第一段授权：拿 token 并打开浏览器授权页 */
    beginAuthorization(): Promise<void>;
    /** 第二段授权：用户在浏览器点 Allow 后回来换取 session key */
    completeAuthorization(): Promise<void>;
    /** 断开：清空 session key 与用户名（不动 enabled 开关） */
    disconnect(): void;
    getPhase(): IRuntimePhase;
}

/** 工厂：无副作用，调用 start() 才开始监听 */
export function createScrobbleRuntime(
    deps: IScrobbleRuntimeDeps,
): IScrobbleRuntime {
    let session: IScrobbleSession = createEmptySession();
    let phase: IRuntimePhase = initialPhase(deps.getConfig());
    let ready = isConfigReady(deps.getConfig());
    let pendingToken: string | null = null;
    let started = false;
    const unsubscribers: Array<() => void> = [];

    function updatePhase(patch: Partial<IRuntimePhase>) {
        phase = { ...phase, ...patch };
        deps.onPhaseChange(phase);
    }

    function currentCredentials(): {
        cred: ILastFmCredentials;
        sessionKey: string;
    } | null {
        const config = deps.getConfig();
        if (!isConfigReady(config)) {
            return null;
        }
        return {
            cred: deps.getCredentials(),
            sessionKey: config.sessionKey as string,
        };
    }

    /** 执行状态机动作；未连接则完全静默（不发任何网络请求） */
    function perform(action: {
        type: "now-playing";
        track: ITrackIdentity;
    } | {
        type: "scrobble";
        track: ITrackIdentity;
        timestamp: number;
        duration: number;
    }) {
        const auth = currentCredentials();
        if (!auth) {
            return;
        }
        const { cred, sessionKey } = auth;
        const task =
            action.type === "now-playing"
                ? deps.client.updateNowPlaying(cred, sessionKey, action.track)
                : deps.client.scrobble(
                    cred,
                    sessionKey,
                    action.track,
                    action.timestamp,
                    action.duration,
                );
        // 首版不做重试队列：网络失败静默忽略，不打断播放、不弹 toast 轰炸
        void Promise.resolve(task).catch(() => undefined);
    }

    function dispatch(event: IScrobbleEvent) {
        const result = advance(session, event);
        session = result.state;
        for (const action of result.actions) {
            perform(action);
        }
    }

    function onConfigUpdated() {
        const config = deps.getConfig();
        const nextReady = isConfigReady(config);
        // 凭据/开关变化后同步 UI 状态
        if (!config.sessionKey) {
            updatePhase({
                phase: "disconnected",
                username: "",
            });
        } else if (phase.phase !== "awaiting-authorization") {
            updatePhase({
                phase: "connected",
                username: config.username ?? phase.username,
            });
        }
        // false → true：重置会话并对当前曲目补发一次 now playing，
        // 让「播放中途启用」也能立刻在 Last.fm 看到正在播放
        if (nextReady && !ready) {
            session = createEmptySession();
            const snapshot = deps.getSnapshot();
            if (snapshot.playing) {
                dispatch({ type: "state-changed", playing: true });
            }
            dispatch({
                type: "music-changed",
                track: normalizeTrack(snapshot.raw),
                now: deps.now() / 1000,
            });
        }
        ready = nextReady;
    }

    return {
        start() {
            if (started) {
                return;
            }
            started = true;
            unsubscribers.push(
                deps.onMusicChanged((raw) => {
                    dispatch({
                        type: "music-changed",
                        track: normalizeTrack(raw),
                        now: deps.now() / 1000,
                    });
                }),
                deps.onStateChanged((playing) => {
                    dispatch({ type: "state-changed", playing });
                }),
                deps.onProgress((currentTime, duration) => {
                    dispatch({ type: "progress", currentTime, duration });
                }),
                deps.onConfigUpdate(onConfigUpdated),
            );
            deps.onPhaseChange(phase);
        },

        stop() {
            for (const off of unsubscribers) {
                off();
            }
            unsubscribers.length = 0;
            started = false;
        },

        async beginAuthorization() {
            const config = deps.getConfig();
            if (!config.apiKey || !config.apiSecret) {
                updatePhase({ lastError: "missing-credentials" });
                return;
            }
            updatePhase({ busy: true, lastError: "" });
            try {
                const token = await deps.client.getToken(
                    deps.getCredentials(),
                );
                pendingToken = token;
                deps.openExternal(
                    buildAuthUrl(config.apiKey, token),
                );
                updatePhase({ phase: "awaiting-authorization", busy: false });
            } catch (e) {
                updatePhase({
                    busy: false,
                    lastError: (e as Error)?.message ?? "getToken failed",
                });
            }
        },

        async completeAuthorization() {
            if (!pendingToken) {
                updatePhase({ lastError: "no-pending-token" });
                return;
            }
            const config = deps.getConfig();
            if (!config.apiKey || !config.apiSecret) {
                updatePhase({ lastError: "missing-credentials" });
                return;
            }
            updatePhase({ busy: true, lastError: "" });
            try {
                const result = await deps.client.getSession(
                    deps.getCredentials(),
                    pendingToken,
                );
                pendingToken = null;
                // setConfig 会触发 onConfigUpdate，由那边统一更新 phase / ready
                deps.setConfig({
                    "lastfm.sessionKey": result.key,
                    "lastfm.username": result.name,
                });
                updatePhase({ busy: false });
            } catch (e) {
                updatePhase({
                    busy: false,
                    lastError: (e as Error)?.message ?? "getSession failed",
                });
            }
        },

        disconnect() {
            pendingToken = null;
            deps.setConfig({
                "lastfm.sessionKey": "",
                "lastfm.username": "",
            });
            updatePhase({
                phase: "disconnected",
                username: "",
                lastError: "",
            });
        },

        getPhase() {
            return phase;
        },
    };
}
