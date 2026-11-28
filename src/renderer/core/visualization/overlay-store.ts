/**
 * 页内音乐可视化浮层的显隐状态。
 *
 * 桌面版把可视化做成独立窗口，显隐由主进程管；
 * 网页版没有多窗口能力，改成页内浮层，显隐就是页面内的一份状态。
 *
 * 这个 store 放在共用目录里，因为播放条按钮与设置页（两端共用组件）
 * 都要读写它 —— 不能让共用组件去 import Web 目录下的模块。
 *
 * 显隐状态与 `visualization.enabled` 配置项**始终保持一致**：
 * 播放条按钮的高亮读的是配置项，而浮层读的是这个 store，
 * 两边各写各的就会出现「按钮亮着但浮层没开」这种不一致。
 */

import Store from "@/common/store";
import AppConfig from "@shared/app-config/renderer";

const overlayStore = new Store<boolean>(false);

/**
 * 配置项被别处改动时（配置同步、手改配置文件等），
 * 浮层状态也要跟着走，否则会出现「按钮亮着但浮层没开」。
 *
 * 订阅放在模块里而不是组件里，是为了保证两端行为一致。
 */
AppConfig.onConfigUpdate((patch) => {
    if (!("visualization.enabled" in patch)) {
        return;
    }
    const enabled = !!AppConfig.getConfig("visualization.enabled");
    if (enabled !== overlayStore.getValue()) {
        overlayStore.setValue(enabled);
    }
});

export const visualizationOverlayStore = overlayStore;

/**
 * 设置页内可视化浮层的显隐。
 *
 * 同时写回配置项，这样播放条按钮的高亮、设置页的勾选框、
 * 以及浮层本身的显隐永远是同一个状态。
 */
export function setVisualizationOverlayVisible(visible: boolean) {
    overlayStore.setValue(visible);
    AppConfig.setConfig({ "visualization.enabled": visible });
}

/**
 * 只改浮层本身，不动配置项。
 *
 * 仅供「启动时按配置恢复」这类场景使用 —— 那里配置项已经是目标值了。
 */
export function initVisualizationOverlay(visible: boolean) {
    overlayStore.setValue(visible);
}

/** 当前是否显示着页内可视化浮层 */
export function isVisualizationOverlayVisible() {
    return overlayStore.getValue();
}
