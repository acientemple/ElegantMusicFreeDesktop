/**
 * Web 版的 message-bus。
 *
 * 桌面版靠 `MessageChannelMain` 在主进程与各个扩展窗口之间传消息，
 * 浏览器里没有多窗口，命令只在**页内**流转：
 *
 * - `sendCommand` → 直接派发给本页注册的 `onCommand` 回调
 * - `syncAppState` → 存一份快照，并通知订阅者（页内可视化、歌词浮层等）
 *
 * 接口形状必须与 `src/shared/message-bus/renderer/main.ts` 期待的
 * `window["@shared/message-bus/main"]` 完全一致。
 */

import type { IAppState, ICommand } from "@shared/message-bus/type";

type ICommandHandler = (data: any, from: "main" | number) => void;

/** 命令名 → 回调集合 */
const commandHandlers = new Map<string, Set<ICommandHandler>>();

/** 当前状态快照 */
let appState: IAppState = {};

/** 状态变更的订阅者 */
const stateSubscribers = new Set<(state: IAppState) => void>();

/** 音频帧的订阅者 */
const frameSubscribers = new Set<(frame: IVisualization.IAudioFrame) => void>();

/** 取帧回调（页内可视化用） */
let frameProvider: ((from: number) => void) | undefined;

export const messageBus = {
    syncAppState(patch: IAppState, _to?: "main" | number) {
        appState = { ...appState, ...patch };
        stateSubscribers.forEach((cb) => {
            try {
                cb(appState);
            } catch {
                // 单个订阅者出错不能影响其它人
            }
        });
    },
    onCommand<K extends keyof ICommand>(
        command: K,
        cb: (data: ICommand[K], from: "main" | number) => void,
    ) {
        const set = commandHandlers.get(command as string) ?? new Set();
        set.add(cb as ICommandHandler);
        commandHandlers.set(command as string, set);
    },
    /**
     * 取消命令订阅。
     *
     * 与桌面版 preload 的 `offCommand` 语义一致：
     * 同一个回调对同一命令重复注册只保留一份，
     * 取消时按引用精确移除。
     */
    offCommand<K extends keyof ICommand>(
        command: K,
        cb: (data: ICommand[K], from: "main" | number) => void,
    ) {
        const set = commandHandlers.get(command as string);
        if (!set) {
            return;
        }
        set.delete(cb as ICommandHandler);
        if (set.size === 0) {
            commandHandlers.delete(command as string);
        }
    },
    sendCommand<K extends keyof ICommand>(command: K, data?: ICommand[K]) {
        commandHandlers.get(command as string)?.forEach((cb) => {
            try {
                cb(data, "main");
            } catch (e) {
                console.error("[web] 命令处理出错", command, e);
            }
        });
    },
    pushVisualizationFrame(frame: IVisualization.IAudioFrame, _to?: number) {
        frameSubscribers.forEach((cb) => {
            try {
                cb(frame);
            } catch {
                // 忽略单个订阅者的异常
            }
        });
    },
    setFrameProvider(provider: (from: number) => void) {
        frameProvider = provider;
    },
};

/** 读当前状态快照 */
export function getAppState() {
    return appState;
}

/** 订阅状态变化 */
export function subscribeAppState(cb: (state: IAppState) => void) {
    stateSubscribers.add(cb);
    return () => {
        stateSubscribers.delete(cb);
    };
}

/** 订阅音频帧 */
export function subscribeVisualizationFrame(
    cb: (frame: IVisualization.IAudioFrame) => void,
) {
    frameSubscribers.add(cb);
    return () => {
        frameSubscribers.delete(cb);
    };
}

/** 请求一帧音频数据（页内可视化用 pull 模型） */
export function requestFrame() {
    frameProvider?.(0);
}
