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
