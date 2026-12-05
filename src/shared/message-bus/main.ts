import { IAppState, ICommand } from "@shared/message-bus/type";
import { IWindowManager } from "@/types/main/window-manager";
import type { IWindowEvents } from "@/types/main/window-manager";
import { BrowserWindow, ipcMain, MessageChannelMain } from "electron";
import { PlayerState, RepeatMode } from "@/common/constant";
import EventEmitter from "eventemitter3";

/**
 * 消息总线
 * 包括应用状态、指令的同步
 */
class MessageBus {

    private windowManager: IWindowManager;
    private extensionWindowIds = new Set<number>();
    private appState: IAppState = {
        musicItem: null,
        playerState: PlayerState.None,
        repeatMode: RepeatMode.Loop,
        lyricText: null,
    };
    private ee = new EventEmitter<{
        stateChanged: [IAppState, IAppState]
    }>();

    /** setup 时注册的那些监听，destroy 时要逐个摘掉 */
    private teardownHandlers: Array<() => void> = [];

    public setup(windowManager: IWindowManager) {
        // 重复 setup 会让监听器挂两次 —— 先拆掉上一轮的
        this.destroy();

        this.windowManager = windowManager;

        // 配置现有窗口
        const extensionWindows = this.windowManager.getExtensionWindows();
        for (const bWindow of extensionWindows) {
            this.createPortForExtensionWindow(bWindow);
        }

        const onWindowCreated = (data: IWindowEvents["WindowCreated"]) => {
            if (data.windowName !== "main") {
                this.createPortForExtensionWindow(data.browserWindow);
            }
        };
        windowManager.on("WindowCreated", onWindowCreated);
        this.teardownHandlers.push(() => {
            windowManager.off("WindowCreated", onWindowCreated);
        });

        const onSyncAppState = (_: unknown, data: IAppState) => {
            this.appState = {
                ...this.appState,
                ...data,
            };
            this.ee.emit("stateChanged", this.appState, data);
        };
        ipcMain.on("@shared/message-bus/sync-app-state", onSyncAppState);
        this.teardownHandlers.push(() => {
            ipcMain.removeListener(
                "@shared/message-bus/sync-app-state",
                onSyncAppState,
            );
        });
    }

    /**
     * 拆除 setup 注册的所有监听。
     *
     * 幂等：重复调用安全。
     */
    public destroy() {
        for (const teardown of this.teardownHandlers) {
            try {
                teardown();
            } catch (e) {
                console.log("messageBus 拆除监听失败", e);
            }
        }
        this.teardownHandlers = [];
    }

    public onAppStateChange(cb: (state: IAppState, changedAppState: IAppState) => void) {
        this.ee.on("stateChanged", cb);
    }

    /**
     * 取消状态订阅。
     *
     * 与 `onAppStateChange` 配对。少了它，重复注册会累积 ——
     * 每注册一次，状态变更就会被处理一遍。
     */
    public offAppStateChange(cb: (state: IAppState, changedAppState: IAppState) => void) {
        this.ee.off("stateChanged", cb);
    }

    /**
     * 发送指令
     * @param command 指令
     * @param data 数据
     */
    public sendCommand<T extends keyof ICommand>(command: T, data?: ICommand[T]) {
        const mainWindow = this.windowManager.mainWindow;
        if (mainWindow) {
            mainWindow.webContents.send("@shared/message-bus/message", {
                type: "command",
                payload: {
                    command,
                    data,
                },
                timestamp: Date.now(),
            });
        }
    }

    public getAppState() {
        return this.appState;
    }

    // 创建通信端口
    private createPortForExtensionWindow(bWindow: BrowserWindow) {
        const mainWindow = this.windowManager.mainWindow;
        if (!mainWindow || bWindow === mainWindow) {
            return;
        }
        const { port1, port2 } = new MessageChannelMain();
        const extWindowId = bWindow.id;
        this.extensionWindowIds.add(extWindowId);

        // 通知主窗口更新
        mainWindow.webContents.postMessage("port", {
            payload: extWindowId,
            type: "mount",
            timestamp: Date.now(),
        }, [port1]);

        bWindow.webContents.postMessage("port", null, [port2]);
        bWindow.on("close", () => {
            mainWindow.webContents.postMessage("port", {
                payload: extWindowId,
                type: "unmount",
                timestamp: Date.now(),
            });
            this.extensionWindowIds.delete(extWindowId);
        });

    }
}


const messageBus = new MessageBus();
export default messageBus;
