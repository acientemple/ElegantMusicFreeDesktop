/**
 * Last.fm scrobble 的装配层（真实外设）。
 *
 * 这一层只做「把项目里的真实模块接进 createScrobbleRuntime」：
 * - trackPlayer 的公开事件订阅（零修改 track-player，见设计文档 §1.2）
 * - AppConfig 读写与变更监听
 * - axios 发 form-urlencoded、crypto-js 算 MD5（不能用 node:crypto）
 * - shellUtil 打开系统浏览器授权页
 * - Store 把运行时状态暴露给设置页
 *
 * 所有判定逻辑在 pure.ts / runtime.ts，这里不含任何业务判断。
 */

import axios from "axios";
import CryptoJS from "crypto-js";

import Store from "@/common/store";
import { PlayerState } from "@/common/constant";
import AppConfig from "@shared/app-config/renderer";
import { shellUtil } from "@shared/utils/renderer";
import trackPlayer from "@renderer/core/track-player";
import { PlayerEvents } from "@renderer/core/track-player/enum";
import type { CurrentTime } from "@renderer/core/track-player/enum";

import type { IAppConfig } from "@/types/app-config";
import { isConfigReady, type ILastFmConfig } from "./pure.ts";
import { createLastFmClient, type ILastFmClientDeps } from "./client.ts";
import {
    createScrobbleRuntime,
    initialPhase,
    type IRawTrack,
    type IRuntimePhase,
    type IScrobbleRuntime,
} from "./runtime.ts";

/** UI 订阅的运行时状态（初值不依赖模块加载期的 AppConfig，start 时会同步） */
const phaseStore = new Store<IRuntimePhase>(initialPhase({}));

export function useLastFmPhase(): IRuntimePhase {
    return phaseStore.useValue();
}

/** 从 AppConfig 读出纯数据投影（去掉 lastfm. 前缀） */
function readConfig(): ILastFmConfig {
    return {
        enabled: AppConfig.getConfig("lastfm.enabled") ?? false,
        apiKey: AppConfig.getConfig("lastfm.apiKey") ?? "",
        apiSecret: AppConfig.getConfig("lastfm.apiSecret") ?? "",
        sessionKey: AppConfig.getConfig("lastfm.sessionKey") ?? "",
        username: AppConfig.getConfig("lastfm.username") ?? "",
    };
}

/** 真实网络客户端：axios POST + crypto-js MD5 */
const clientDeps: ILastFmClientDeps = {
    async postForm(url, params) {
        const body = new URLSearchParams(params).toString();
        const response = await axios.post(url, body, {
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout: 15_000,
        });
        return response.data;
    },
    md5(input) {
        return CryptoJS.MD5(input).toString(CryptoJS.enc.Hex);
    },
};

const client = createLastFmClient(clientDeps);

/**
 * 播放器事件 → runtime 归一化事件的转接登记表。
 * runtime 的订阅可独立退订，播放器侧只注册一次。
 */
const musicCbs: Set<(raw: IRawTrack | null) => void> = new Set();
const stateCbs: Set<(playing: boolean) => void> = new Set();
const progressCbs: Set<(t: number, d: number) => void> = new Set();
const configCbs: Set<() => void> = new Set();

function wirePlayerEvents(): () => void {
    const onMusic = (musicItem: IMusic.IMusicItem | null) => {
        musicCbs.forEach((cb) => cb(musicItem as IRawTrack | null));
    };
    const onState = (state: PlayerState) => {
        stateCbs.forEach((cb) => cb(state === PlayerState.Playing));
    };
    const onProgress = (progress: CurrentTime) => {
        progressCbs.forEach((cb) =>
            cb(progress.currentTime, progress.duration),
        );
    };

    trackPlayer.on(PlayerEvents.MusicChanged, onMusic);
    trackPlayer.on(PlayerEvents.StateChanged, onState);
    trackPlayer.on(PlayerEvents.ProgressChanged, onProgress);

    return () => {
        trackPlayer.off(PlayerEvents.MusicChanged, onMusic);
        trackPlayer.off(PlayerEvents.StateChanged, onState);
        trackPlayer.off(PlayerEvents.ProgressChanged, onProgress);
    };
}

let runtime: IScrobbleRuntime | null = null;
let unwirePlayer: (() => void) | null = null;
let configSubscriber:
    | ((patch: IAppConfig, config: IAppConfig) => void)
    | null = null;

/** 装配并启动；在 bootstrap 调用一次（幂等） */
export function setupLastFmScrobbler(): IScrobbleRuntime {
    if (runtime) {
        return runtime;
    }

    unwirePlayer = wirePlayerEvents();

    configSubscriber = () => {
        configCbs.forEach((cb) => cb());
    };
    AppConfig.onConfigUpdate(configSubscriber);

    runtime = createScrobbleRuntime({
        onMusicChanged(cb) {
            musicCbs.add(cb);
            return () => musicCbs.delete(cb);
        },
        onStateChanged(cb) {
            stateCbs.add(cb);
            return () => stateCbs.delete(cb);
        },
        onProgress(cb) {
            progressCbs.add(cb);
            return () => progressCbs.delete(cb);
        },
        onConfigUpdate(cb) {
            configCbs.add(cb);
            return () => configCbs.delete(cb);
        },
        getConfig: readConfig,
        getCredentials() {
            const config = readConfig();
            return {
                apiKey: config.apiKey ?? "",
                apiSecret: config.apiSecret ?? "",
            };
        },
        setConfig(patch) {
            AppConfig.setConfig(patch as unknown as IAppConfig);
        },
        getSnapshot() {
            return {
                raw: trackPlayer.currentMusic as IRawTrack | null,
                playing: trackPlayer.playerState === PlayerState.Playing,
            };
        },
        client,
        openExternal(url) {
            shellUtil.openExternal(url);
        },
        now: () => Date.now(),
        onPhaseChange(phase) {
            phaseStore.setValue(phase);
        },
    });

    runtime.start();
    return runtime;
}

/** 完整卸载（测试 / 将来热卸载用）：解绑播放器与配置订阅 */
export function teardownLastFmScrobbler() {
    runtime?.stop();
    runtime = null;
    unwirePlayer?.();
    unwirePlayer = null;
    if (configSubscriber) {
        AppConfig.offConfigUpdate(configSubscriber);
        configSubscriber = null;
    }
}

/** 供设置页调用：第一段授权（拿 token + 打开浏览器） */
export function beginLastFmAuthorization() {
    return runtime?.beginAuthorization() ?? Promise.resolve();
}

/** 供设置页调用：第二段授权（浏览器点 Allow 后换 session key） */
export function completeLastFmAuthorization() {
    return runtime?.completeAuthorization() ?? Promise.resolve();
}

/** 供设置页调用：断开（清空 session key / 用户名） */
export function disconnectLastFm() {
    runtime?.disconnect();
}

/** 供设置页/诊断读取：当前配置是否齐备 */
export function isLastFmReady() {
    return isConfigReady(readConfig());
}
