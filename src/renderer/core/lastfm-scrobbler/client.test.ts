import assert from "node:assert/strict";
import test from "node:test";
import {
    createLastFmClient,
    LastFmError,
    signParams,
    type ILastFmClientDeps,
} from "./client.ts";
import {
    buildSignatureString,
    LASTFM_API_URL,
} from "./pure.ts";

/** 可观测 deps：记录每次 POST，md5 用确定性替身（真实算法由 crypto-js 在 index 注入） */
function makeDeps(response: unknown = {}) {
    const calls: Array<{ url: string; params: Record<string, string> }> = [];
    const deps: ILastFmClientDeps = {
        postForm: async (url, params) => {
            calls.push({ url, params });
            return response;
        },
        md5: (input) => `md5(${input})`,
    };
    return { deps, calls };
}

const credentials = { apiKey: "KEY", apiSecret: "SEC" };
const track = {
    artist: "Radiohead",
    title: "OK Computer",
    album: "OK Computer",
    duration: 240,
};

test("signParams：补 api_sig，且 format 不参与签名", () => {
    const params = {
        method: "auth.getToken",
        api_key: "KEY",
        format: "json",
    };
    const signed = signParams(params, "SEC", (s) => `md5(${s})`);
    assert.equal(signed.api_sig, "md5(api_keyKEYmethodauth.getTokenSEC)");
    assert.equal(signed.format, "json");
    assert.equal(signed.method, "auth.getToken");
    // 原参数表不被就地修改
    assert.equal("api_sig" in params, false);
    // 与 pure 的签名串一致
    assert.equal(
        buildSignatureString(params, "SEC"),
        "api_keyKEYmethodauth.getTokenSEC",
    );
});

test("getToken：POST 到官方端点，参数与签名正确，返回 token", async () => {
    const { deps, calls } = makeDeps({ token: "TOK" });
    const client = createLastFmClient(deps);
    const token = await client.getToken(credentials);
    assert.equal(token, "TOK");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, LASTFM_API_URL);
    assert.deepEqual(calls[0].params, {
        method: "auth.getToken",
        api_key: "KEY",
        format: "json",
        api_sig: "md5(api_keyKEYmethodauth.getTokenSEC)",
    });
});

test("getToken：响应无 token 抛 LastFmError", async () => {
    const { deps } = makeDeps({});
    await assert.rejects(
        () => createLastFmClient(deps).getToken(credentials),
        LastFmError,
    );
});

test("getSession：带 token 请求，返回 key 与 name", async () => {
    const { deps, calls } = makeDeps({
        session: { key: "SK", name: "james" },
    });
    const session = await createLastFmClient(deps).getSession(
        credentials,
        "TOK",
    );
    assert.deepEqual(session, { key: "SK", name: "james" });
    assert.deepEqual(calls[0].params, {
        method: "auth.getSession",
        api_key: "KEY",
        token: "TOK",
        format: "json",
        api_sig: "md5(api_keyKEYmethodauth.getSessiontokenTOKSEC)",
    });
});

test("getSession：响应无 session 抛 LastFmError", async () => {
    const { deps } = makeDeps({});
    await assert.rejects(
        () => createLastFmClient(deps).getSession(credentials, "TOK"),
        LastFmError,
    );
});

test("updateNowPlaying：参数表含 sk，签名覆盖全部必填项", async () => {
    const { deps, calls } = makeDeps({});
    await createLastFmClient(deps).updateNowPlaying(credentials, "SK", track);
    const params = calls[0].params;
    assert.equal(params.method, "track.updateNowPlaying");
    assert.equal(params.sk, "SK");
    assert.equal(params.artist, "Radiohead");
    assert.equal(params.track, "OK Computer");
    assert.equal(params.album, "OK Computer");
    assert.equal(params.duration, "240");
    assert.equal(
        params.api_sig,
        "md5(" +
            buildSignatureString(
                {
                    method: "track.updateNowPlaying",
                    artist: "Radiohead",
                    track: "OK Computer",
                    album: "OK Computer",
                    duration: "240",
                    api_key: "KEY",
                    sk: "SK",
                    format: "json",
                },
                "SEC",
            ) +
            ")",
    );
});

test("scrobble：索引参数、timestamp、签名完整", async () => {
    const { deps, calls } = makeDeps({});
    await createLastFmClient(deps).scrobble(
        credentials,
        "SK",
        track,
        1700000000,
        240,
    );
    const params = calls[0].params;
    assert.equal(params.method, "track.scrobble");
    assert.equal(params["artist[0]"], "Radiohead");
    assert.equal(params["track[0]"], "OK Computer");
    assert.equal(params["timestamp[0]"], "1700000000");
    assert.equal(params["album[0]"], "OK Computer");
    assert.equal(params["duration[0]"], "240");
    assert.equal(params.sk, "SK");
    assert.equal(
        params.api_sig,
        "md5(" +
            buildSignatureString(
                {
                    method: "track.scrobble",
                    "artist[0]": "Radiohead",
                    "track[0]": "OK Computer",
                    "timestamp[0]": "1700000000",
                    "album[0]": "OK Computer",
                    "duration[0]": "240",
                    api_key: "KEY",
                    sk: "SK",
                    format: "json",
                },
                "SEC",
            ) +
            ")",
    );
    // format 参数随请求发送，但不进入签名串
    assert.equal(params.format, "json");
    assert.ok(!params.api_sig.includes("formatjson"));
});

test("call：Last.fm 业务错误（HTTP 200 + error 字段）统一抛 LastFmError", async () => {
    const { deps } = makeDeps({ error: 9, message: "Invalid session key" });
    await assert.rejects(
        () =>
            createLastFmClient(deps).updateNowPlaying(credentials, "BAD", track),
        (e: Error) => {
            assert.ok(e instanceof LastFmError);
            assert.equal(e.message, "Invalid session key");
            return true;
        },
    );
});

test("call：网络异常包装成 LastFmError，且带上原始信息", async () => {
    const deps: ILastFmClientDeps = {
        postForm: async () => {
            throw new Error("ECONNRESET");
        },
        md5: (s) => s,
    };
    await assert.rejects(
        () => createLastFmClient(deps).getToken(credentials),
        (e: Error) => {
            assert.ok(e instanceof LastFmError);
            assert.match(e.message, /ECONNRESET/);
            return true;
        },
    );
});
