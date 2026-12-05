import assert from "node:assert/strict";
import test from "node:test";
import {
    advance,
    buildAuthUrl,
    buildGetSessionParams,
    buildGetTokenParams,
    buildNowPlayingParams,
    buildScrobbleParams,
    buildSignatureString,
    createEmptySession,
    isConfigReady,
    isSameTrack,
    LASTFM_API_ACCOUNT_URL,
    LASTFM_API_URL,
    LASTFM_AUTH_URL,
    MAX_PROGRESS_DELTA_SECONDS,
    MAX_SCROBBLE_WAIT_SECONDS,
    MIN_TRACK_DURATION_SECONDS,
    normalizeTrack,
    parseApiError,
    parseSessionResponse,
    parseTokenResponse,
    shouldScrobble,
    SIGNATURE_EXCLUDED_KEYS,
    type IScrobbleEvent,
    type ITrackIdentity,
} from "./pure.ts";

const track: ITrackIdentity = {
    artist: "Radiohead",
    title: "OK Computer",
    album: "OK Computer",
    duration: 240,
};

/* ------------------------------------------------------------------ *
 * 常量契约：改动阈值必须是有意识的决定，不是顺手改的
 * ------------------------------------------------------------------ */

test("常量：端点、授权页、申请页、阈值与签名排除项锁值", () => {
    assert.equal(LASTFM_API_URL, "https://ws.audioscrobbler.com/2.0/");
    assert.equal(LASTFM_AUTH_URL, "https://www.last.fm/api/auth/");
    assert.equal(
        LASTFM_API_ACCOUNT_URL,
        "https://www.last.fm/api/account/create",
    );
    assert.equal(MIN_TRACK_DURATION_SECONDS, 30);
    assert.equal(MAX_SCROBBLE_WAIT_SECONDS, 240);
    assert.equal(MAX_PROGRESS_DELTA_SECONDS, 2);
    assert.deepEqual([...SIGNATURE_EXCLUDED_KEYS], [
        "format",
        "callback",
        "api_sig",
    ]);
});

/* ------------------------------------------------------------------ *
 * 会话与曲目
 * ------------------------------------------------------------------ */

test("createEmptySession：全字段归零", () => {
    assert.deepEqual(createEmptySession(), {
        track: null,
        startedAt: 0,
        playedSeconds: 0,
        lastPosition: 0,
        duration: 0,
        nowPlayingSent: false,
        scrobbled: false,
        playing: false,
    });
});

test("isSameTrack：按 artist+title 判定，null 只与自身相同", () => {
    assert.equal(isSameTrack(null, null), true);
    assert.equal(isSameTrack(track, null), false);
    assert.equal(isSameTrack(null, track), false);
    assert.equal(isSameTrack(track, { ...track }), true);
    assert.equal(isSameTrack(track, { ...track, album: "other" }), true);
    assert.equal(isSameTrack(track, { ...track, artist: "Muse" }), false);
    assert.equal(isSameTrack(track, { ...track, title: "Paranoid Android" }), false);
});

test("normalizeTrack：去空白、缺 artist/title 返回 null、duration 只收有限正数", () => {
    assert.equal(normalizeTrack(null), null);
    assert.equal(normalizeTrack({ artist: " ", title: "x" }), null);
    assert.equal(normalizeTrack({ artist: "a" }), null);
    assert.deepEqual(
        normalizeTrack({ artist: "  A  ", title: "  T  " }),
        { artist: "A", title: "T" },
    );
    assert.deepEqual(
        normalizeTrack({ artist: "A", title: "T", album: "  ", duration: 0 }),
        { artist: "A", title: "T" },
    );
    assert.deepEqual(
        normalizeTrack({
            artist: "A",
            title: "T",
            album: " Al ",
            duration: 200.6,
        }),
        { artist: "A", title: "T", album: "Al", duration: 200.6 },
    );
    assert.equal(
        normalizeTrack({ artist: "A", title: "T", duration: Number.NaN })?.duration,
        undefined,
    );
    assert.equal(
        normalizeTrack({ artist: "A", title: "T", duration: "180" })?.duration,
        undefined,
    );
});

test("isConfigReady：开关与三项凭据缺一即 false", () => {
    const full = {
        enabled: true,
        apiKey: "k",
        apiSecret: "s",
        sessionKey: "sk",
    };
    assert.equal(isConfigReady(full), true);
    assert.equal(isConfigReady({ ...full, enabled: false }), false);
    assert.equal(isConfigReady({ ...full, apiKey: "" }), false);
    assert.equal(isConfigReady({ ...full, apiSecret: "" }), false);
    assert.equal(isConfigReady({ ...full, sessionKey: "" }), false);
    assert.equal(isConfigReady({}), false);
});

/* ------------------------------------------------------------------ *
 * URL / 签名 / 参数表
 * ------------------------------------------------------------------ */

test("buildAuthUrl：api_key 与 token 都做 URL 编码", () => {
    assert.equal(
        buildAuthUrl("a b", "t&k"),
        "https://www.last.fm/api/auth/?api_key=a%20b&token=t%26k",
    );
});

test("buildSignatureString：字典序拼接、排除三项、末尾追加 secret", () => {
    // 字典序 api_key < method；format 被排除
    assert.equal(
        buildSignatureString(
            { method: "auth.getToken", api_key: "KEY", format: "json" },
            "SECRET",
        ),
        "api_keyKEYmethodauth.getTokenSECRET",
    );
    // 可选参数为空 / null / undefined 不下发也不参与签名
    assert.equal(
        buildSignatureString(
            { method: "m", album: "", duration: undefined, extra: null },
            "S",
        ),
        "methodmS",
    );
    // 数字值按字符串拼
    assert.equal(
        buildSignatureString({ b: "2", a: 1 }, "S"),
        "a1b2S",
    );
    // 索引参数按字典序落在正确位置
    assert.equal(
        buildSignatureString(
            {
                "track[0]": "T",
                "artist[0]": "A",
                method: "track.scrobble",
                api_key: "K",
                sk: "SK",
                format: "json",
                api_sig: "ignored",
                callback: "ignored",
            },
            "SEC",
        ),
        "api_keyKartist[0]Amethodtrack.scrobbleskSKtrack[0]TSEC",
    );
});

test("buildGetTokenParams：方法名与 api_key", () => {
    assert.deepEqual(buildGetTokenParams("K"), {
        method: "auth.getToken",
        api_key: "K",
        format: "json",
    });
});

test("buildGetSessionParams：带 token", () => {
    assert.deepEqual(buildGetSessionParams("K", "TOK"), {
        method: "auth.getSession",
        api_key: "K",
        token: "TOK",
        format: "json",
    });
});

test("buildNowPlayingParams：可选 album/duration 只在有值时下发，duration 取整", () => {
    assert.deepEqual(buildNowPlayingParams(track, "K", "SK"), {
        method: "track.updateNowPlaying",
        artist: "Radiohead",
        track: "OK Computer",
        album: "OK Computer",
        duration: "240",
        api_key: "K",
        sk: "SK",
        format: "json",
    });
    const minimal = { artist: "A", title: "T" };
    assert.deepEqual(buildNowPlayingParams(minimal, "K", "SK"), {
        method: "track.updateNowPlaying",
        artist: "A",
        track: "T",
        api_key: "K",
        sk: "SK",
        format: "json",
    });
});

test("buildScrobbleParams：索引键、timestamp 向下取整、可选字段", () => {
    assert.deepEqual(buildScrobbleParams(track, 1700000000.9, 240.4, "K", "SK"), {
        method: "track.scrobble",
        "artist[0]": "Radiohead",
        "track[0]": "OK Computer",
        "timestamp[0]": "1700000000",
        "album[0]": "OK Computer",
        "duration[0]": "240",
        api_key: "K",
        sk: "SK",
        format: "json",
    });
    const minimal = { artist: "A", title: "T" };
    assert.deepEqual(buildScrobbleParams(minimal, 100, 0, "K", "SK"), {
        method: "track.scrobble",
        "artist[0]": "A",
        "track[0]": "T",
        "timestamp[0]": "100",
        api_key: "K",
        sk: "SK",
        format: "json",
    });
});

/* ------------------------------------------------------------------ *
 * 响应解析
 * ------------------------------------------------------------------ */

test("parseTokenResponse：只接受非空字符串 token", () => {
    assert.equal(parseTokenResponse({ token: "TOK" }), "TOK");
    assert.equal(parseTokenResponse({ token: "" }), null);
    assert.equal(parseTokenResponse({}), null);
    assert.equal(parseTokenResponse(null), null);
    assert.equal(parseTokenResponse("TOK"), null);
});

test("parseSessionResponse：取 key/name，缺 key 返回 null", () => {
    assert.deepEqual(parseSessionResponse({ session: { key: "SK", name: "james" } }), {
        key: "SK",
        name: "james",
    });
    assert.deepEqual(parseSessionResponse({ session: { key: "SK" } }), {
        key: "SK",
        name: "",
    });
    assert.equal(parseSessionResponse({ session: {} }), null);
    assert.equal(parseSessionResponse({}), null);
    assert.equal(parseSessionResponse(null), null);
});

test("parseApiError：识别 error 字段并给出可读消息", () => {
    assert.equal(
        parseApiError({ error: 9, message: "Invalid session key" }),
        "Invalid session key",
    );
    assert.equal(parseApiError({ error: 6 }), "Last.fm error 6");
    assert.equal(parseApiError({ error: 0 }), "Last.fm error 0");
    assert.equal(parseApiError({}), null);
    assert.equal(parseApiError(null), null);
});

/* ------------------------------------------------------------------ *
 * scrobble 阈值
 * ------------------------------------------------------------------ */

test("shouldScrobble：>30s 且播放 ≥ min(时长/2, 240s)", () => {
    assert.equal(shouldScrobble(30, 1000), false, "恰好 30s 不上报");
    assert.equal(shouldScrobble(30.1, 15.05), true);
    assert.equal(shouldScrobble(200, 99), false, "差一点不到一半");
    assert.equal(shouldScrobble(200, 100), true, "达到一半即上报");
    assert.equal(shouldScrobble(1000, 239), false, "超长曲要等满 4 分钟");
    assert.equal(shouldScrobble(1000, 240), true, "4 分钟封顶");
    assert.equal(shouldScrobble(Number.NaN, 999), false);
    assert.equal(shouldScrobble(200, Number.NaN), false);
});

/* ------------------------------------------------------------------ *
 * 状态机
 * ------------------------------------------------------------------ */

test("advance music-changed：新曲产出 now-playing 并初始化会话", () => {
    const r = advance(createEmptySession(), {
        type: "music-changed",
        track,
        now: 1700000000.9,
    });
    assert.deepEqual(r.actions, [{ type: "now-playing", track }]);
    assert.equal(r.state.startedAt, 1700000000);
    assert.equal(r.state.duration, 240);
    assert.equal(r.state.nowPlayingSent, true);
    assert.equal(r.state.scrobbled, false);
    assert.equal(r.state.playedSeconds, 0);
});

test("advance music-changed：同一首重复触发不重复上报", () => {
    const first = advance(createEmptySession(), {
        type: "music-changed",
        track,
        now: 1000,
    });
    const again = advance(first.state, {
        type: "music-changed",
        track: { ...track },
        now: 2000,
    });
    assert.deepEqual(again.actions, []);
    assert.equal(again.state.startedAt, 1000);
});

test("advance music-changed：切歌时 flush 上一首已达标但未提交的曲目", () => {
    const started = advance(createEmptySession(), {
        type: "music-changed",
        track,
        now: 1000,
    }).state;
    // 手工构造「已播放达标但尚未提交」的会话（模拟进度事件恰好没打到的边界）
    const eligible = { ...started, playedSeconds: 120 };
    const nextTrack: ITrackIdentity = { artist: "Muse", title: "Hysteria" };
    const r = advance(eligible, {
        type: "music-changed",
        track: nextTrack,
        now: 1500,
    });
    assert.equal(r.actions.length, 2);
    assert.deepEqual(r.actions[0], {
        type: "scrobble",
        track,
        timestamp: 1000,
        duration: 240,
    });
    assert.deepEqual(r.actions[1], { type: "now-playing", track: nextTrack });
    assert.equal(r.state.startedAt, 1500);
});

test("advance music-changed：切到 null 清空会话；切到未达标曲目不 flush", () => {
    const started = advance(createEmptySession(), {
        type: "music-changed",
        track,
        now: 1000,
    }).state;
    const toNull = advance(started, {
        type: "music-changed",
        track: null,
        now: 1010,
    });
    assert.deepEqual(toNull.actions, []);
    assert.deepEqual(toNull.state, createEmptySession());

    const notEligible = { ...started, playedSeconds: 10 };
    const r = advance(notEligible, {
        type: "music-changed",
        track: { artist: "Muse", title: "Hysteria" },
        now: 1010,
    });
    assert.deepEqual(r.actions, [
        { type: "now-playing", track: { artist: "Muse", title: "Hysteria" } },
    ]);
});

test("advance state-changed：只切 playing 标记，无动作", () => {
    const s = createEmptySession();
    const on = advance(s, { type: "state-changed", playing: true });
    assert.equal(on.state.playing, true);
    assert.deepEqual(on.actions, []);
    const same = advance(on.state, { type: "state-changed", playing: true });
    assert.equal(same.state, on.state, "同值返回原状态引用");
    const off = advance(on.state, { type: "state-changed", playing: false });
    assert.equal(off.state.playing, false);
});

test("advance progress：只在播放态累计正常增量，seek 跳变只更新基准", () => {
    let state = advance(createEmptySession(), {
        type: "music-changed",
        track,
        now: 1000,
    }).state;
    state = advance(state, { type: "state-changed", playing: true }).state;

    let r = advance(state, { type: "progress", currentTime: 1, duration: 240 });
    assert.equal(r.state.playedSeconds, 1);
    assert.equal(r.state.lastPosition, 1);
    assert.deepEqual(r.actions, []);
    state = r.state;

    // 暂停中不累计
    state = advance(state, { type: "state-changed", playing: false }).state;
    r = advance(state, { type: "progress", currentTime: 2, duration: 240 });
    assert.equal(r.state.playedSeconds, 1);
    assert.equal(r.state.lastPosition, 2, "基准仍更新");
    state = r.state;

    // 恢复播放：seek 到 100，delta=98 > 2 → 不计入
    state = advance(state, { type: "state-changed", playing: true }).state;
    r = advance(state, { type: "progress", currentTime: 100, duration: 240 });
    assert.equal(r.state.playedSeconds, 1);
    assert.equal(r.state.lastPosition, 100);
    state = r.state;

    // 回退（循环播放）也不计入
    r = advance(state, { type: "progress", currentTime: 0, duration: 240 });
    assert.equal(r.state.playedSeconds, 1);
    assert.equal(r.state.lastPosition, 0);
    state = r.state;

    // 正常推进 1s
    r = advance(state, { type: "progress", currentTime: 1, duration: 240 });
    assert.equal(r.state.playedSeconds, 2);
});

test("advance progress：无曲目时无动作；duration 由进度补足", () => {
    const r = advance(createEmptySession(), {
        type: "progress",
        currentTime: 5,
        duration: 300,
    });
    assert.deepEqual(r.actions, []);
    assert.equal(r.state.duration, 0, "没有曲目时不记录时长");

    const noDuration = advance(createEmptySession(), {
        type: "music-changed",
        track: { artist: "A", title: "T" },
        now: 1000,
    }).state;
    const r2 = advance(noDuration, {
        type: "progress",
        currentTime: 1,
        duration: 180,
    });
    assert.equal(r2.state.duration, 180, "用实际进度补上时长");
});

test("advance progress：达标即产出一次 scrobble，之后不再重复", () => {
    let state = advance(createEmptySession(), {
        type: "music-changed",
        track: { artist: "A", title: "T", duration: 60 },
        now: 1700000000,
    }).state;
    state = advance(state, { type: "state-changed", playing: true }).state;

    // 时长 60 → 阈值 30s；每次推进 1s
    let fires = 0;
    let scrobbleActionAt = -1;
    for (let pos = 1; pos <= 40; pos += 1) {
        const r = advance(state, {
            type: "progress",
            currentTime: pos,
            duration: 60,
        });
        state = r.state;
        for (const action of r.actions) {
            if (action.type === "scrobble") {
                fires += 1;
                scrobbleActionAt = pos;
                assert.equal(action.timestamp, 1700000000);
                assert.equal(action.duration, 60);
                assert.deepEqual(action.track, {
                    artist: "A",
                    title: "T",
                    duration: 60,
                });
            }
        }
    }
    assert.equal(fires, 1, "整首歌只提交一次");
    assert.equal(scrobbleActionAt, 30, "恰好在达到一半时长时提交");
    assert.equal(state.scrobbled, true);
});

test("advance：未知事件走防御分支，状态与动作不变", () => {
    const s = createEmptySession();
    const r = advance(s, { type: "unknown" } as unknown as IScrobbleEvent);
    assert.equal(r.state, s);
    assert.deepEqual(r.actions, []);
});
