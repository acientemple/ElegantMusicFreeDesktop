/**
 * 装配层（真实 index.ts）的行为单测。
 *
 * runtime.test.ts 验证的是可注入编排；这里验证「真实外设接线」：
 * - setupLastFmScrobbler() 只注册三个 trackPlayer 事件，不调用任何音频方法；
 * - 播放器事件 → axios POST 的 nowPlaying / scrobble 全链路；
 * - 授权按钮 → shellUtil.openExternal → 配置写入；
 * - teardown 解绑所有订阅。
 *
 * 用 Node 22 module.registerHooks 把外设换成可观测 stub，
 * pure/client/runtime 三层仍是真实代码（相对路径走 nextResolve）。
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import * as nodeModule from "node:module";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const registerHooks = (nodeModule as any).registerHooks as (hooks: any) => void;
const srcRoot = path.resolve(process.cwd(), "src");

interface IAssemblyState {
    playerListeners: Map<string, Set<(...args: any[]) => void>>;
    playerOnCalls: Array<[string, (...args: any[]) => void]>;
    playerOffCalls: Array<[string, (...args: any[]) => void]>;
    forbiddenCalls: string[];
    posts: Array<{ url: string; body: string; headers: any }>;
    opened: string[];
    config: Record<string, unknown>;
    configCbs: Set<() => void>;
    phases: unknown[];
    currentMusic: unknown;
    playerState: number;
}

const state: IAssemblyState = {
    playerListeners: new Map(),
    playerOnCalls: [],
    playerOffCalls: [],
    forbiddenCalls: [],
    posts: [],
    opened: [],
    config: {},
    configCbs: new Set(),
    phases: [],
    currentMusic: null,
    playerState: 1,
};
(globalThis as any).__lastfmAssemblyState = state;

const mk = (code: string) =>
    "data:text/javascript," + encodeURIComponent(code);

/** axios stub：按请求体里的 method 返回对应的 Last.fm 响应 */
const axiosStub = mk(`
const s = globalThis.__lastfmAssemblyState;
export default {
  async post(url, body, config) {
    s.posts.push({ url, body, headers: config?.headers });
    const method = new URLSearchParams(body).get("method");
    if (method === "auth.getToken") return { data: { token: "TOKEN_123" } };
    if (method === "auth.getSession")
      return { data: { session: { key: "SK_NEW", name: "bob" } } };
    return { data: {} };
  },
};
`);

const cryptoStub = mk(`
export default {
  MD5: (input) => ({ toString: () => "md5(" + input + ")" }),
  enc: { Hex: "hex" },
};
`);

const storeStub = mk(`
const s = globalThis.__lastfmAssemblyState;
export default class Store {
  constructor(init) { this.value = init; }
  setValue(v) { this.value = v; s.phases.push(v); }
  useValue() { return this.value; }
  getValue() { return this.value; }
  onValueChange() { return () => {}; }
}
`);

const constantStub = mk(`
export const PlayerState = { None: 0, Playing: 1, Paused: 2, Buffering: 3 };
`);

const appConfigStub = mk(`
const s = globalThis.__lastfmAssemblyState;
export default {
  getConfig(key) { return s.config[key]; },
  setConfig(patch) {
    Object.assign(s.config, patch);
    s.configCbs.forEach((cb) => cb());
  },
  onConfigUpdate(cb) { s.configCbs.add(cb); },
  offConfigUpdate(cb) { s.configCbs.delete(cb); },
  getAllConfig() { return s.config; },
  reset() {},
};
`);

const utilsStub = mk(`
const s = globalThis.__lastfmAssemblyState;
export const shellUtil = {
  openExternal(url) { s.opened.push(url); },
  openPath() {},
  showItemInFolder: async () => false,
};
`);

const trackPlayerStub = mk(`
const s = globalThis.__lastfmAssemblyState;
const obj = {
  on(evt, cb) {
    s.playerOnCalls.push([evt, cb]);
    if (!s.playerListeners.has(evt)) s.playerListeners.set(evt, new Set());
    s.playerListeners.get(evt).add(cb);
  },
  off(evt, cb) {
    s.playerOffCalls.push([evt, cb]);
    s.playerListeners.get(evt)?.delete(cb);
  },
  get currentMusic() { return s.currentMusic; },
  get playerState() { return s.playerState; },
  // 任何音频链路方法被调用都记为违规
  pause() { s.forbiddenCalls.push("pause"); },
  play() { s.forbiddenCalls.push("play"); },
  setTrack() { s.forbiddenCalls.push("setTrack"); },
  setAudioOutputDevice() { s.forbiddenCalls.push("setAudioOutputDevice"); },
  setAutoNextInterceptor() { s.forbiddenCalls.push("setAutoNextInterceptor"); },
};
export default obj;
`);

const playerEnumStub = mk(`
export const PlayerEvents = {
  MusicChanged: "music-changed",
  StateChanged: "state-changed",
  ProgressChanged: "progress-changed",
};
`);

/** 只剩 .d.ts 的纯类型模块 */
const typeStub = mk("export const IAppConfig = undefined;");

const specMocks = new Map<string, string>([
    ["axios", axiosStub],
    ["crypto-js", cryptoStub],
    ["@/common/store", storeStub],
    ["@/common/constant", constantStub],
    ["@shared/app-config/renderer", appConfigStub],
    ["@shared/utils/renderer", utilsStub],
    ["@renderer/core/track-player", trackPlayerStub],
    ["@renderer/core/track-player/enum", playerEnumStub],
    ["@/types/app-config", typeStub],
]);

function aliasBase(specifier: string): string | null {
    if (specifier.startsWith("@/"))
        return path.join(srcRoot, specifier.slice(2));
    if (specifier.startsWith("@shared/"))
        return path.join(srcRoot, "shared", specifier.slice(8));
    if (specifier.startsWith("@renderer/"))
        return path.join(srcRoot, "renderer", specifier.slice(10));
    return null;
}

registerHooks({
    resolve(specifier: string, context: any, nextResolve: any) {
        if (specMocks.has(specifier)) {
            return { url: specMocks.get(specifier), shortCircuit: true };
        }
        const base = aliasBase(specifier);
        if (base) {
            for (const suffix of [".ts", ".tsx", ".js", "/index.ts"]) {
                if (fs.existsSync(base + suffix)) {
                    return {
                        url: pathToFileURL(base + suffix).href,
                        shortCircuit: true,
                    };
                }
            }
            return { url: typeStub, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});

let mod: any;
let buildSignatureString: (
    params: Record<string, string | number | undefined | null>,
    secret: string,
) => string;

/** 只清空「观测量」，不动装配层长期持有的监听器登记表（单例） */
function resetObservations() {
    state.forbiddenCalls.length = 0;
    state.posts.length = 0;
    state.opened.length = 0;
    state.phases.length = 0;
    state.currentMusic = null;
    state.playerState = 1;
    Object.assign(state.config, {
        "lastfm.enabled": true,
        "lastfm.apiKey": "KEY",
        "lastfm.apiSecret": "SEC",
        "lastfm.sessionKey": "SK",
        "lastfm.username": "james",
    });
}

before(async () => {
    // 动态 import() 的参数列表不允许尾逗号（TS1009），先算好 URL 再单行导入
    const pureUrl = pathToFileURL(
        path.join(srcRoot, "renderer/core/lastfm-scrobbler/pure.ts"),
    ).href;
    buildSignatureString = (await import(pureUrl)).buildSignatureString;
    const indexUrl = pathToFileURL(
        path.join(srcRoot, "renderer/core/lastfm-scrobbler/index.ts"),
    ).href;
    mod = await import(indexUrl);
    resetObservations();
    mod.setupLastFmScrobbler();
});

function emit(event: string, ...args: unknown[]) {
    for (const cb of state.playerListeners.get(event) ?? []) {
        cb(...args);
    }
}

function parsed(post: { body: string }): Record<string, string> {
    return Object.fromEntries(new URLSearchParams(post.body).entries());
}

describe("真实装配层", () => {
    it("setup 只注册三个播放器事件，不触碰音频链路", () => {
        assert.equal(state.playerOnCalls.length, 3);
        assert.deepEqual(
            state.playerOnCalls.map(([evt]) => evt).sort(),
            ["music-changed", "progress-changed", "state-changed"],
        );
        assert.equal(state.playerListeners.size, 3);
        assert.deepEqual(state.forbiddenCalls, []);
    });

    it("切歌 → now playing 请求带正确签名与参数", () => {
        resetObservations();
        emit("music-changed", {
            artist: "Radiohead",
            title: "OK Computer",
            album: "OK Computer",
            duration: 60,
        });
        const last = state.posts[state.posts.length - 1];
        assert.ok(last, "应发出一次 POST");
        const params = parsed(last);
        assert.equal(params.method, "track.updateNowPlaying");
        assert.equal(params.artist, "Radiohead");
        assert.equal(params.track, "OK Computer");
        assert.equal(params.sk, "SK");
        assert.equal(params.format, "json");
        const { api_sig: sig, ...rest } = params;
        assert.equal(sig, `md5(${buildSignatureString(rest, "SEC")})`);
        assert.equal(
            last.headers["Content-Type"],
            "application/x-www-form-urlencoded",
        );
        assert.deepEqual(state.forbiddenCalls, []);
    });

    it("播放达标 → 提交一次 scrobble，之后不重复", () => {
        resetObservations();
        emit("music-changed", {
            artist: "A",
            title: "T",
            duration: 60,
        });
        const beforeCount = state.posts.length;
        emit("state-changed", 1);
        for (let pos = 1; pos <= 40; pos += 1) {
            emit("progress-changed", { currentTime: pos, duration: 60 });
        }
        const scrobblePosts = state.posts
            .slice(beforeCount)
            .filter((p) => parsed(p).method === "track.scrobble");
        assert.equal(scrobblePosts.length, 1);
        assert.ok(parsed(scrobblePosts[0])["timestamp[0]"]);
        assert.deepEqual(state.forbiddenCalls, [], "全程未触碰音频链路");
    });

    it("关闭开关后不发任何请求", () => {
        resetObservations();
        state.config["lastfm.enabled"] = false;
        emit("music-changed", { artist: "A", title: "T", duration: 60 });
        assert.equal(state.posts.length, 0);
    });

    it("授权流程：getToken → 打开授权页 → getSession 写入 session key", async () => {
        resetObservations();
        state.config["lastfm.sessionKey"] = "";
        await mod.beginLastFmAuthorization();
        assert.equal(state.opened.length, 1);
        assert.match(
            state.opened[0],
            /^https:\/\/www\.last\.fm\/api\/auth\/\?api_key=KEY&token=TOKEN_123$/,
        );

        await mod.completeLastFmAuthorization();
        assert.equal(state.config["lastfm.sessionKey"], "SK_NEW");
        assert.equal(state.config["lastfm.username"], "bob");
        // 授权请求带签名
        const tokenPost = parsed(state.posts[0]);
        assert.equal(tokenPost.method, "auth.getToken");
        assert.ok(tokenPost.api_sig.startsWith("md5("));
    });

    it("isLastFmReady 反映配置齐备度", () => {
        resetObservations();
        assert.equal(mod.isLastFmReady(), true);
        state.config["lastfm.sessionKey"] = "";
        assert.equal(mod.isLastFmReady(), false);
    });

    it("teardown 解绑所有播放器与配置订阅", () => {
        resetObservations();
        state.playerOffCalls.length = 0;
        mod.teardownLastFmScrobbler();
        assert.equal(state.playerOffCalls.length, 3);
        assert.equal(state.configCbs.size, 0);
        const beforeCount = state.posts.length;
        emit("music-changed", { artist: "A", title: "T" });
        assert.equal(state.posts.length, beforeCount);
        // 恢复装配，保持单例状态干净
        mod.setupLastFmScrobbler();
    });
});
