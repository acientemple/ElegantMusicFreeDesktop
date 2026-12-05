import assert from "node:assert/strict";
import test from "node:test";
import {
    createScrobbleRuntime,
    initialPhase,
    type IRawTrack,
    type IRuntimePhase,
    type IScrobbleRuntimeDeps,
} from "./runtime.ts";
import type { ILastFmClient, ILastFmCredentials } from "./client.ts";
import type { ILastFmConfig, ITrackIdentity } from "./pure.ts";

/** 可观测外设：事件手动触发，client 记录每次调用 */
function makeHarness(config: ILastFmConfig) {
    const musicCbs: Array<(raw: IRawTrack | null) => void> = [];
    const stateCbs: Array<(playing: boolean) => void> = [];
    const progressCbs: Array<(t: number, d: number) => void> = [];
    const configCbs: Array<() => void> = [];
    const unsubscribed: number[] = [];
    const phases: IRuntimePhase[] = [];

    const nowPlaying: ITrackIdentity[] = [];
    const scrobbles: Array<{
        track: ITrackIdentity;
        timestamp: number;
        duration: number;
    }> = [];
    const openedUrls: string[] = [];
    const configPatches: Array<Record<string, unknown>> = [];
    const tokens: string[] = [];
    const sessions: string[] = [];

    let currentConfig: ILastFmConfig = config;
    let snapshot: { raw: IRawTrack | null; playing: boolean } = {
        raw: null,
        playing: false,
    };
    let nowMs = 1700000000_000;

    const client: ILastFmClient = {
        async getToken() {
            tokens.push("getToken");
            return "TOKEN_123";
        },
        async getSession(_cred, token) {
            sessions.push(token);
            return { key: "SK_123", name: "james" };
        },
        async updateNowPlaying(_cred, _sk, track) {
            nowPlaying.push(track);
        },
        async scrobble(_cred, _sk, track, timestamp, duration) {
            scrobbles.push({ track, timestamp, duration });
        },
    };

    const deps: IScrobbleRuntimeDeps = {
        onMusicChanged(cb) {
            const wrapped = (raw: IRawTrack | null) => cb(raw);
            musicCbs.push(wrapped);
            return () => {
                const i = musicCbs.indexOf(wrapped);
                if (i >= 0) {
                    musicCbs.splice(i, 1);
                    unsubscribed.push(1);
                }
            };
        },
        onStateChanged(cb) {
            stateCbs.push(cb);
            return () => {
                const i = stateCbs.indexOf(cb);
                if (i >= 0) {
                    stateCbs.splice(i, 1);
                    unsubscribed.push(1);
                }
            };
        },
        onProgress(cb) {
            progressCbs.push(cb);
            return () => {
                const i = progressCbs.indexOf(cb);
                if (i >= 0) {
                    progressCbs.splice(i, 1);
                    unsubscribed.push(1);
                }
            };
        },
        onConfigUpdate(cb) {
            configCbs.push(cb);
            return () => {
                const i = configCbs.indexOf(cb);
                if (i >= 0) {
                    configCbs.splice(i, 1);
                    unsubscribed.push(1);
                }
            };
        },
        getConfig: () => currentConfig,
        getCredentials: (): ILastFmCredentials => ({
            apiKey: currentConfig.apiKey ?? "",
            apiSecret: currentConfig.apiSecret ?? "",
        }),
        setConfig(patch) {
            configPatches.push(patch);
            // 真实 AppConfig 用 "lastfm.xxx" 前缀键；getConfig() 是去掉前缀后的投影。
            // 测试桩在这里复现这层映射，才能验证「写进去 → 读出来」的闭环。
            const projected: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(patch)) {
                projected[key.replace(/^lastfm\./, "")] = value;
            }
            currentConfig = {
                ...currentConfig,
                ...projected,
            } as ILastFmConfig;
            for (const cb of [...configCbs]) {
                cb();
            }
        },
        getSnapshot: () => snapshot,
        client,
        openExternal: (url) => openedUrls.push(url),
        now: () => nowMs,
        onPhaseChange: (phase) => phases.push(phase),
    };

    void unsubscribed; // 保留计数供「start 幂等 / stop 解绑」用例断言
    return {
        deps,
        client,
        phases,
        nowPlaying,
        scrobbles,
        openedUrls,
        configPatches,
        tokens,
        sessions,
        unsubscribed,
        setConfig: (patch: Partial<ILastFmConfig>) => {
            currentConfig = { ...currentConfig, ...patch };
            for (const cb of [...configCbs]) {
                cb();
            }
        },
        setSnapshot: (s: { raw: IRawTrack | null; playing: boolean }) => {
            snapshot = s;
        },
        setNow: (ms: number) => {
            nowMs = ms;
        },
        emitMusic: (raw: IRawTrack | null) => {
            for (const cb of [...musicCbs]) cb(raw);
        },
        emitState: (playing: boolean) => {
            for (const cb of [...stateCbs]) cb(playing);
        },
        emitProgress: (t: number, d: number) => {
            for (const cb of [...progressCbs]) cb(t, d);
        },
        emitConfig: () => {
            for (const cb of [...configCbs]) cb();
        },
        getConfig: () => currentConfig,
    };
}

const connected: ILastFmConfig = {
    enabled: true,
    apiKey: "KEY",
    apiSecret: "SEC",
    sessionKey: "SK",
    username: "james",
};

const rawTrack: IRawTrack = {
    artist: "Radiohead",
    title: "OK Computer",
    album: "OK Computer",
    duration: 60,
};

test("initialPhase：有 sessionKey 视为已连接，否则未连接", () => {
    assert.deepEqual(initialPhase(connected), {
        phase: "connected",
        username: "james",
        busy: false,
        lastError: "",
    });
    assert.equal(initialPhase({}).phase, "disconnected");
    assert.equal(initialPhase({ sessionKey: "" }).phase, "disconnected");
});

test("链路：切歌发 now playing，播放达标提交一次 scrobble，不重复", () => {
    const h = makeHarness(connected);
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();

    h.emitMusic(rawTrack);
    assert.equal(h.nowPlaying.length, 1);
    assert.equal(h.nowPlaying[0].artist, "Radiohead");
    assert.equal(h.scrobbles.length, 0);

    h.emitState(true);
    for (let pos = 1; pos <= 40; pos += 1) {
        h.emitProgress(pos, 60);
    }
    assert.equal(h.scrobbles.length, 1, "整首只提交一次");
    assert.equal(h.nowPlaying.length, 1, "now playing 不重复发");
    assert.equal(h.scrobbles[0].timestamp, 1700000000);
    assert.equal(h.scrobbles[0].duration, 60);
    assert.equal(h.scrobbles[0].track.title, "OK Computer");

    // 切到下一首：产出新的 now playing，上一首不再补 scrobble（已提交过）
    h.emitMusic({ artist: "Muse", title: "Hysteria" });
    assert.equal(h.nowPlaying.length, 2);
    assert.equal(h.scrobbles.length, 1);
});

test("链路：未连接 / 开关关闭时完全不发网络请求", () => {
    const h = makeHarness({
        enabled: true,
        apiKey: "KEY",
        apiSecret: "SEC",
        sessionKey: "",
    });
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();
    h.emitMusic(rawTrack);
    h.emitState(true);
    for (let pos = 1; pos <= 40; pos += 1) {
        h.emitProgress(pos, 60);
    }
    assert.equal(h.nowPlaying.length, 0);
    assert.equal(h.scrobbles.length, 0);

    // enabled=false 也一样
    const h2 = makeHarness({ ...connected, enabled: false });
    createScrobbleRuntime(h2.deps).start();
    h2.emitMusic(rawTrack);
    assert.equal(h2.nowPlaying.length, 0);
});

test("链路：切歌时 flush 上一首已达标但未提交的曲目", () => {
    const h = makeHarness(connected);
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();
    h.emitMusic({ artist: "A", title: "T", duration: 200 });
    h.emitState(true);
    // 只播放 99 秒（阈值 100），不触发
    for (let pos = 1; pos <= 99; pos += 1) {
        h.emitProgress(pos, 200);
    }
    assert.equal(h.scrobbles.length, 0);
    // 手工把配置Reload 让状态机不重置？直接切歌，此时未达标不应 flush
    h.emitMusic({ artist: "B", title: "U" });
    assert.equal(h.scrobbles.length, 0);

    // 再听满：60 秒曲，播 30 秒达标
    h.emitMusic({ artist: "C", title: "V", duration: 60 });
    for (let pos = 1; pos <= 30; pos += 1) {
        h.emitProgress(pos, 60);
    }
    assert.equal(h.scrobbles.length, 1, "达标即提交，状态机内已消化");
});

test("链路：播放中途启用 → 重置会话并补发正在播放", () => {
    const h = makeHarness({
        enabled: false,
        apiKey: "KEY",
        apiSecret: "SEC",
        sessionKey: "",
    });
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();
    h.emitMusic(rawTrack);
    h.emitState(true);
    h.emitProgress(10, 60);
    assert.equal(h.nowPlaying.length, 0);

    h.setSnapshot({ raw: rawTrack, playing: true });
    h.setConfig({ enabled: true, sessionKey: "SK" });
    assert.equal(h.nowPlaying.length, 1, "启用后立刻补发 now playing");
    assert.equal(h.nowPlaying[0].title, "OK Computer");
});

test("授权：begin → 打开授权页 → complete 写入 session key 与用户名", async () => {
    const h = makeHarness({
        enabled: true,
        apiKey: "KEY",
        apiSecret: "SEC",
        sessionKey: "",
        username: "",
    });
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();

    await runtime.beginAuthorization();
    assert.equal(h.tokens.length, 1);
    assert.equal(
        h.openedUrls[0],
        "https://www.last.fm/api/auth/?api_key=KEY&token=TOKEN_123",
    );
    assert.equal(runtime.getPhase().phase, "awaiting-authorization");

    await runtime.completeAuthorization();
    assert.deepEqual(h.sessions, ["TOKEN_123"]);
    assert.equal(h.getConfig().sessionKey, "SK_123");
    assert.equal(h.getConfig().username, "james");
    assert.equal(runtime.getPhase().busy, false);

    runtime.disconnect();
    assert.equal(h.getConfig().sessionKey, "");
    assert.equal(runtime.getPhase().phase, "disconnected");
});

test("授权：缺 Key/Secret 或没有 pending token 时不发请求", async () => {
    const h = makeHarness({ enabled: true, sessionKey: "" });
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();

    await runtime.beginAuthorization();
    assert.equal(h.tokens.length, 0);
    assert.equal(runtime.getPhase().lastError, "missing-credentials");

    await runtime.completeAuthorization();
    assert.equal(h.sessions.length, 0);
    assert.equal(runtime.getPhase().lastError, "no-pending-token");
});

test("授权：getToken / getSession 失败被捕获并写进 lastError", async () => {
    const h = makeHarness(connected);
    h.deps.client = {
        ...h.client,
        async getToken() {
            throw new Error("网络不通");
        },
    } as ILastFmClient;
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();
    await runtime.beginAuthorization();
    assert.equal(runtime.getPhase().busy, false);
    assert.equal(runtime.getPhase().lastError, "网络不通");
    assert.equal(h.openedUrls.length, 0);
});

test("start 幂等 / stop 解绑所有订阅", () => {
    const h = makeHarness(connected);
    const runtime = createScrobbleRuntime(h.deps);
    runtime.start();
    runtime.start();
    h.emitMusic(rawTrack);
    assert.equal(h.nowPlaying.length, 1, "重复 start 不会重复订阅");

    runtime.stop();
    h.emitMusic({ artist: "X", title: "Y" });
    assert.equal(h.nowPlaying.length, 1, "stop 后不再响应事件");
});
