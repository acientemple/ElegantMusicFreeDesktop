/**
 * 播放音乐
 */
import albumImg from "@/assets/imgs/album-cover.jpg";
import getUrlExt from "@/renderer/utils/get-url-ext";
import Hls, { Events as HlsEvents, HlsConfig } from "hls.js";
import { isSameMedia } from "@/common/media-util";
import { PlayerState } from "@/common/constant";
import ControllerBase from "@renderer/core/track-player/controller/controller-base";
import { ErrorReason } from "@renderer/core/track-player/enum";
import Dexie from "dexie";
import { IAudioController } from "@/types/audio-controller";
import { resolveMediaUrl } from "@renderer/utils/media-url";
import {
    buildPrewarmHeaders,
    isPrewarmErrorFatal,
    shouldPrewarm,
} from "./prewarm";
import {
    clearMediaSessionMetadata,
    setMediaSessionMetadata,
    setMediaSessionPlaybackState,
} from "@renderer/core/track-player/media-session";
import Promise = Dexie.Promise;


class AudioController extends ControllerBase implements IAudioController {
    private audio: HTMLAudioElement;
    private hls: Hls;

    /**
     * 播放中进度多久没推进就认为音源断了（毫秒）。
     * 数据提前耗尽时音频元素不会报错，只是停在原地不动，
     * 只能靠「进度不前进」来判断。
     */
    private static readonly STALL_TIMEOUT = 8000;
    /** 检查间隔 */
    private static readonly STALL_CHECK_INTERVAL = 1000;
    /** 本地文件明显短于标称时长的比例阈值 */
    private static readonly INCOMPLETE_RATIO = 0.9;

    private stallTimer: ReturnType<typeof setInterval> | null = null;

    /**
     * 当前预热请求的取消句柄。
     *
     * 切歌/换源时必须取消旧的预热 —— 否则上一首的预热请求会占着
     * 连接，甚至把 HTTP 缓存写成上一首的内容（URL 不同不会串，
     * 但会白白浪费一条热连接和带宽）。
     */
    private prewarmController: AbortController | null = null;
    /** 预热对应的 URL，用来判断缓存是否还有效 */
    private prewarmUrl: string | null = null;

    /** 上一次进度推进的时间戳 */
    private lastProgressAt = Date.now();
    /** 上一次记录的播放位置 */
    private lastPosition = 0;
    /** 本次播放是否已经上报过中断 */
    private stallReported = false;

    private _playerState: PlayerState = PlayerState.None;
    get playerState() {
        return this._playerState;
    }
    set playerState(value: PlayerState) {
        if (this._playerState !== value) {
            this.onPlayerStateChanged?.(value);
        }
        this._playerState = value;

    }

    public musicItem: IMusic.IMusicItem | null = null;

    /** 实际用于播放的地址，供声音识别复用 */
    public resolvedSourceUrl: string | null = null;

    /**
     * 切源后要跳转到的位置。
     * 刚换地址时音频元数据还没加载好，直接设 currentTime 会被忽略，
     * 这里先记下来，等 loadedmetadata 再跳
     */
    private pendingSeek: number | null = null;

    /**
     * 全局音量（用户偏好里的那个）。
     * audio.volume 是最终值 = 全局音量 × 本地增益，
     * 拆成两个因子，唱卡拉OK 时才好在不污染用户偏好的前提下单独调人声
     */
    private userVolume = 1;

    /** 本地增益：唱卡拉OK 的人声推子，1 表示不调整 */
    private localGain = 1;

    get hasSource() {
        return !!this.audio.src;
    }

    /**
     * 暴露音频元素给可视化分析用。
     * 只读——调用方不得改动 src / crossOrigin / volume，
     * 否则会影响播放。
     */
    get mediaElement() {
        return this.audio;
    }

    constructor() {
        super();
        this.audio = new Audio();
        this.audio.preload = "auto";
        this.audio.controls = false;

        /**
         * iOS Safari 的两个硬要求，缺一个就出问题：
         *
         * 1. **媒体元素必须在文档里**。
         *    `new Audio()` 造出来的游离元素不在 DOM 中，iOS 会把它当成
         *    随时可回收的后台资源：切后台 / 锁屏后播放会被掐断，
         *    锁屏与控制中心里也拿不到「Now Playing」条目，
         *    于是用户既看不到曲目信息，也没法从锁屏暂停/停止。
         *    挂到一个隐藏容器里即可，桌面版（Electron）也没有副作用。
         *
         * 2. **必须带 `playsinline`**。
         *    否则 iOS 会把媒体当成视频接管，试图全屏播放。
         */
        this.audio.setAttribute("playsinline", "");
        this.audio.setAttribute("webkit-playsinline", "");
        this.audio.style.display = "none";
        if (typeof document !== "undefined" && document.body) {
            document.body.appendChild(this.audio);
        }

        ////// events
        this.audio.onplaying = () => {
            this.playerState = PlayerState.Playing;
            setMediaSessionPlaybackState("playing");
        };

        this.audio.onpause = () => {
            this.playerState = PlayerState.Paused;
            setMediaSessionPlaybackState("paused");
        };

        this.audio.onerror = (event) => {
            this.playerState = PlayerState.Paused;
            setMediaSessionPlaybackState("paused");
            this.onError?.(ErrorReason.EmptyResource, event as any);
        };

        this.audio.ontimeupdate = () => {
            this.onProgressUpdate?.({
                currentTime: this.audio.currentTime,
                duration: this.audio.duration, // 缓冲中是Infinity
            });
        };

        /**
         * 时长变了就报一次。
         *
         * HLS 音源的时长要等缓冲得差不多了才从 Infinity 变成真实值，
         * 只靠 ontimeupdate 会错过那一刻 —— 而那一刻正是判断
         * 「拿到的到底是不是 30 秒试听片段」的关键。
         */
        this.audio.ondurationchange = () => {
            this.onProgressUpdate?.({
                currentTime: this.audio.currentTime,
                duration: this.audio.duration,
            });
        };

        // this.audio.onseeking = () => {
        //     this.playerState = PlayerState.Buffering;
        // }
        //
        // this.audio.onseeked = () => {
        //     this.playerState = PlayerState.Playing;
        // }

        this.audio.onended = () => {
            this.playerState = PlayerState.Paused;
            this.onEnded?.();
        };

        // 刚换完音源时元数据才到货，这时候补上之前记下的跳转
        this.audio.onloadedmetadata = () => {
            this.applyPendingSeek();
            this.checkLocalSourceComplete();
            /**
             * 元数据一到货就知道音频的真实长度了。
             * 试听片段的判定靠的就是这个长度 —— 只等 ontimeupdate 的话
             * 要等播放起来才量得到，开播瞬间其实已经量到了。
             */
            this.onProgressUpdate?.({
                currentTime: this.audio.currentTime,
                duration: this.audio.duration,
            });
        };

        this.audio.onvolumechange = () => {
            // 只有当音量被外部改掉时才当成全局音量变化。
            // 我们自己算出来的最终音量会被忽略，免得把混音增益写进用户偏好
            const expected = this.getEffectiveVolume();
            if (Math.abs(this.audio.volume - expected) < 0.001) {
                return;
            }
            this.userVolume = this.audio.volume;
            this.onVolumeChange?.(this.userVolume);
        };

        this.audio.onratechange = () => {
            this.onSpeedChange?.(this.audio.playbackRate);
        };


        // @ts-ignore  isDev
        window.ad = this.audio;

        // 盯着播放进度：数据提前耗尽时音频元素不会报错，只是停在原地
        this.stallTimer = setInterval(
            () => this.checkStall(),
            AudioController.STALL_CHECK_INTERVAL,
        );
    }

    /**
     * 播放中断检测。
     *
     * 音源（网络流或没下全的本地文件）中途断掉时，音频元素不一定报错，
     * 只是进度不再前进、声音也没了。这里用「进度多久没动」来判断，
     * 一旦确认中断就通知上层换源续播。
     */
    private checkStall() {
        const audio = this.audio;
        if (!audio || !this.hasSource || audio.paused || audio.ended) {
            this.lastPosition = audio?.currentTime ?? 0;
            this.lastProgressAt = Date.now();
            this.stallReported = false;
            return;
        }
        if (audio.currentTime > this.lastPosition + 0.01) {
            this.lastPosition = audio.currentTime;
            this.lastProgressAt = Date.now();
            this.stallReported = false;
            return;
        }
        if (this.stallReported) {
            return;
        }
        if (Date.now() - this.lastProgressAt < AudioController.STALL_TIMEOUT) {
            return;
        }
        this.stallReported = true;
        this.onStalled?.();
    }

    /**
     * 本地文件明显短于标称时长 → 文件没下全。
     *
     * 下载中断会留下半截文件（见 webworkers/downloader.ts 的完整性校验），
     * 这种文件播到断点就没声音了。在线音源比标称短是正常的（试听片段），不处理。
     */
    private checkLocalSourceComplete() {
        const declared = Number(this.musicItem?.duration) || 0;
        const actual = this.audio.duration;
        if (!declared || !isFinite(actual) || actual <= 0) {
            return;
        }
        if (actual >= declared * AudioController.INCOMPLETE_RATIO) {
            return;
        }
        if (!this.audio.src.startsWith("file:")) {
            return;
        }
        this.onSourceIncomplete?.(actual, declared);
    }

    private initHls(config?: Partial<HlsConfig>) {
        if (!this.hls) {
            // hls.js 默认只向前缓冲 30 秒。线上吞吐在 61–180 KB/s 之间
            // 剧烈波动，30 秒的余量扛不住一次慢速段，buffer 很容易见底
            // 导致卡顿。提到 60 秒，让抖动有足够空间被吸收。
            // maxMaxBufferLength 保持 600 秒不变（hls 默认），避免内存失控。
            const bufferConfig: Partial<HlsConfig> = {
                maxBufferLength: 60,
                ...config,
            };
            this.hls = new Hls(bufferConfig);
            this.hls.attachMedia(this.audio);
            this.hls.on(HlsEvents.ERROR, (evt, error) => {
                this.onError(ErrorReason.EmptyResource, error);
            });
        }
    }

    private destroyHls() {
        if (this.hls) {
            this.hls.detachMedia();
            this.hls.off(HlsEvents.ERROR);
            this.hls.destroy();
            this.hls = null;
        }
    }

    destroy(): void {
        if (this.stallTimer) {
            clearInterval(this.stallTimer);
            this.stallTimer = null;
        }
        this.destroyHls();
        this.reset();
    }

    pause(): void {
        if (this.hasSource) {
            this.audio.pause();
        }
    }

    play(): void {
        if (this.hasSource) {
            this.audio.play().catch((e) => {
                // 浏览器的自动播放策略：没有用户手势时会被拒绝
                // （iOS Safari 尤其严格）。把这件事告诉上层，
                // 让它能在用户下一次交互时重试。
                if (e?.name === "NotAllowedError") {
                    this.onPlayBlocked?.();
                }
            });
        }
    }

    reset(): void {
        this.playerState = PlayerState.None;
        this.cancelPrewarm();
        this.audio.src = "";
        this.audio.removeAttribute("src");
        // 残留的跳转请求属于上一首歌，留着会被下一首的 loadedmetadata 套用
        this.pendingSeek = null;
        clearMediaSessionMetadata();
        setMediaSessionPlaybackState("none");
        this.resetStallWatch();
    }

    /** 换歌/换源之后重新开始盯进度 */
    private resetStallWatch() {
        this.lastPosition = 0;
        this.lastProgressAt = Date.now();
        this.stallReported = false;
    }

    seekTo(seconds: number): void {
        this.pendingSeek = seconds;
        this.applyPendingSeek();
    }

    /** 元数据就绪后补上之前记下的跳转 */
    private applyPendingSeek() {
        if (this.pendingSeek === null) {
            return;
        }
        if (!this.hasSource || !isFinite(this.pendingSeek)) {
            return;
        }
        const duration = this.audio.duration;
        if (isNaN(duration)) {
            // 元数据还没加载好，等 loadedmetadata
            return;
        }
        this.audio.currentTime = Math.min(this.pendingSeek, duration);
        this.pendingSeek = null;
    }

    setLoop(isLoop: boolean): void {
        this.audio.loop = isLoop;
    }

    setSinkId(deviceId: string): Promise<void> {
        return (this.audio as any).setSinkId(deviceId);
    }

    setSpeed(speed: number): void {
        this.audio.defaultPlaybackRate = speed;
        this.audio.playbackRate = speed;
    }

    prepareTrack(musicItem: IMusic.IMusicItem) {
        this.musicItem = { ...musicItem };
        this.cancelPrewarm();
        this.resetStallWatch();

        // 1. update metadata
        setMediaSessionMetadata(
            musicItem.title,
            musicItem.artist,
            musicItem.album,
            musicItem.artwork ?? albumImg,
        );

        // 2. reset track
        this.playerState = PlayerState.None;
        this.audio.src = "";
        this.audio.removeAttribute("src");
        // 换歌了，上一首遗留的跳转不能带到新歌上
        // （本首歌自己的续播位置由 setTrack 在设好音源后再 seekTo）
        this.pendingSeek = null;
        setMediaSessionPlaybackState("none");
    }

    /**
     * 预热音源：在设置 audio.src 之前，先用 Range 请求取两个字节。
     *
     * 线上实测 TTFB 1.4–2.0 秒，而 DNS+TCP 只要 1–2 ms ——
     * 贵的那一段是「等服务器给第一个字节」。这次预热把等待提前付掉，
     * 随后的正式播放请求复用同一条热连接与 HTTP 缓存，起播更快。
     *
     * 注意：这是**纯优化**，失败必须完全静默 ——
     * 正式请求会走正常路径，预热失败不该让播放出错或弹提示。
     */
    private prewarm(url: string): void {
        this.cancelPrewarm();

        if (!shouldPrewarm(url)) {
            return;
        }

        const controller = new AbortController();
        this.prewarmController = controller;
        this.prewarmUrl = url;

        fetch(url, {
            method: "GET",
            headers: buildPrewarmHeaders(),
            signal: controller.signal,
        })
            .then((res) => {
                // 拿到响应头就够了，body 不用读 —— 取消它以省带宽。
                // 取消自己这次请求不会影响后续的正式播放请求。
                if (res.body) {
                    void res.body.cancel().catch(() => undefined);
                }
            })
            .catch((error) => {
                void isPrewarmErrorFatal(error);
                // AbortError 是切歌时的正常取消，忽略即可
            });
    }

    /** 取消尚未完成的预热请求 */
    private cancelPrewarm(): void {
        if (this.prewarmController) {
            this.prewarmController.abort();
            this.prewarmController = null;
        }
        this.prewarmUrl = null;
    }

    setTrackSource(trackSource: IMusic.IMusicSource, musicItem: IMusic.IMusicItem): void {
        this.musicItem = { ...musicItem };
        this.resetStallWatch();

        // 1. update metadata
        setMediaSessionMetadata(
            musicItem.title,
            musicItem.artist,
            musicItem.album,
            musicItem.artwork ?? albumImg,
        );


        // 2. convert url and headers
        //    改写逻辑与探测（source-fallback）共用同一个函数 ——
        //    探测必须测「播放器真正会用的那个地址」，否则结论不成立
        const { url, headers } = resolveMediaUrl(
            trackSource.url,
            trackSource.headers,
            trackSource.userAgent,
        );

        if (!url) {
            this.onError(ErrorReason.EmptyResource, new Error("url is empty"));
            return;
        }

        // 记录实际使用的地址，供声音识别直接抓取音频
        this.resolvedSourceUrl = url;

        // 3. set real source
        if (getUrlExt(trackSource.url) === ".m3u8") {
            if (Hls.isSupported()) {
                this.initHls();
                this.hls.loadSource(url);
            } else {
                this.onError(ErrorReason.UnsupportedResource);
                return;
            }
        } else if (headers) {
            fetch(url, {
                method: "GET",
                headers: {
                    ...trackSource.headers,
                },
            })
                .then(async (res) => {
                    const blob = await res.blob();
                    if (isSameMedia(this.musicItem, musicItem)) {
                        this.audio.src = URL.createObjectURL(blob);
                    }
                });
        } else {
            // 普通音频是流式的（audio.src 直接指向 URL）。
            // 先预热再设 src —— 预热拿到的热连接与 HTTP 缓存会被
            // 随后的正式请求复用，省掉 1.4–2 秒的 TTFB。
            this.prewarm(url);
            this.audio.src = url;
        }
    }

    setVolume(volume: number): void {
        this.userVolume = Math.min(1, Math.max(0, Number(volume) || 0));
        this.applyEffectiveVolume();
        // 主动上报，避免 volumechange 事件因为音量没变而不触发
        this.onVolumeChange?.(this.userVolume);
    }

    /**
     * 本地增益（唱卡拉OK 的人声推子）。
     * 不写用户偏好，只影响当前这次播放
     */
    setLocalGain(gain: number): void {
        this.localGain = Math.min(1, Math.max(0, Number(gain) || 0));
        this.applyEffectiveVolume();
    }

    /** 全局音量 × 本地增益 */
    private getEffectiveVolume(): number {
        return Math.min(1, Math.max(0, this.userVolume * this.localGain));
    }

    private applyEffectiveVolume(): void {
        const volume = this.getEffectiveVolume();
        if (Math.abs(this.audio.volume - volume) < 0.001) {
            return;
        }
        this.audio.volume = volume;
    }
}

export default AudioController;
