/**
 * iOS / Safari 的音频解锁。
 *
 * 浏览器的自动播放策略管两件事：
 *
 * 1. **AudioContext**：必须处于 `running` 才会产出数据（可视化才有画面）。
 *    iOS Safari 更严格——**只有在用户手势里创建的 AudioContext**
 *    才可能直接进入 running。等到真正要分析时再建就晚了，
 *    那一刻已经没有手势了，可视化会一直是「没反应」。
 *
 * 2. **带声播放**：`play()` 必须发生在用户手势里。
 *    我们的取源链路是异步的（要向服务端要音源地址），
 *    `play()` 落在手势之外就可能被拒。
 *    拦下之后记在播放器里，等用户下一次交互时重试。
 *
 * 所以在**第一次用户交互**时统一做这两件事。
 */

import { audioAnalyzer } from "@renderer/core/visualization";
import trackPlayer from "@renderer/core/track-player";

/** 能代表「用户交互」的事件 */
const UNLOCK_EVENTS = ["pointerdown", "touchstart", "keydown"] as const;

let installed = false;

/**
 * 把 Web Audio 切到「媒体通道」。
 *
 * iOS 把 Web Audio 的输出默认路由到**铃铛通道**（ambient），
 * 硬件静音开关一拨就没声；而 `<audio>` 媒体元素走的是**媒体通道**，不受影响。
 * （WebKit bug 237322）
 *
 * 这个差别对我们是实打实的：网页版的可视化走策略 B，
 * 音源的音频要经过 AudioContext 再从 destination 出来——
 * 只要手机上静音开关是开的，**开着可视化就听不到歌**。
 *
 * iOS 17+ 提供了 `navigator.audioSession.type = "playback"` 来切换通道。
 * 必须在**用户手势里同步设置**，放到手势之外不保证生效。
 * 老系统没有这个 API，静默跳过即可（`display: none` 的 `<audio>` 仍走媒体通道）。
 */
function routeWebAudioToMediaChannel() {
    try {
        const nav = navigator as Navigator & {
            audioSession?: { type: string };
        };
        if (nav.audioSession) {
            nav.audioSession.type = "playback";
        }
    } catch {
        // 不支持的浏览器忽略
    }
}

/**
 * 装上音频解锁。
 *
 * 监听器用捕获阶段挂在 document 上：要在 React 的事件处理之前跑，
 * 这样重试的 `play()` 还落在这一次手势里。
 */
export function setupAudioUnlock(): void {
    if (installed) {
        return;
    }
    installed = true;

    const onGesture = () => {
        // Web Audio 切到媒体通道（iOS 17+）
        routeWebAudioToMediaChannel();
        // 分析用的 AudioContext：在手势里建 + 恢复
        audioAnalyzer.resume();
        // 之前被自动播放策略拦下的播放：重试
        trackPlayer.retryBlockedPlay();
    };

    UNLOCK_EVENTS.forEach((eventName) => {
        document.addEventListener(eventName, onGesture, {
            capture: true,
            passive: true,
        });
    });
}
