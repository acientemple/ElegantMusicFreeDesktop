import { ChildProcess, fork } from "child_process";
import { app, ipcMain } from "electron";
import { IWindowManager } from "@/types/main/window-manager";
import { ServiceName } from "@shared/service-manager/common";
import getResourcePath from "@/common/get-resource-path";
import {
    canStopService,
    INITIAL_RETRY_DELAY,
    nextRetryDelay,
    portToHost,
    shouldRestartService,
} from "./pure";


class ServiceInstance {
    private serviceProcess: ChildProcess = null;
    private retryTimeOut = INITIAL_RETRY_DELAY;
    private started = false;
    private subprocessName: string;
    /** 已经排了一次自动重启，避免叠加出多个定时器 */
    private restartPending = false;

    private hostChangeCallback: (host: string | null) => void;

    public serviceName: string;

    constructor(serviceName: string, subprocessPath: string) {
        this.serviceName = serviceName;
        this.subprocessName = subprocessPath;
    }


    onHostChange(callback: (host: string | null) => void) {
        this.hostChangeCallback = callback;
    }


    start() {
        if (this.started) {
            return;
        }
        this.started = true;
        this.restartPending = false;
        const servicePath = getResourcePath(".service/" + this.subprocessName + ".js");
        this.serviceProcess = fork(servicePath);

        interface IMessage {
            type: "port",
            port: number
        }

        this.serviceProcess.on("message", (msg: IMessage) => {
            const host = portToHost(msg?.port);
            if (host) {
                this.hostChangeCallback?.(host);
            }
        });

        this.serviceProcess.on("error", () => {
            this.scheduleRestart();
        });

        this.serviceProcess.on("exit", (code) => {
            console.error(`Service exited with code ${code}. Restarting...`);
            this.scheduleRestart();
        });
    }

    /**
     * 安排一次自动重启。
     *
     * 原来的写法是直接在 exit/error 回调里 `setTimeout(() => this.start())`，
     * 但 `start()` 开头有 `if (this.started) return;` ——
     * 退出时 `started` 仍然是 true，于是重启的 `start()` 会**立刻返回**，
     * 子进程永远起不来，自动重启形同虚设。
     *
     * 现在改为：先把 `started` 置为 false（允许下次 start 真正执行），
     * 再排一次退避重试。
     */
    private scheduleRestart() {
        if (!shouldRestartService(this.started, this.restartPending)) {
            return;
        }
        this.restartPending = true;
        // 允许下一次 start() 真正执行
        this.started = false;

        const delay = this.retryTimeOut;
        this.retryTimeOut = nextRetryDelay(this.retryTimeOut);

        setTimeout(() => {
            this.restartPending = false;
            if (!this.started) {
                this.start();
            }
        }, delay);
    }

    stop() {
        this.started = false;
        this.restartPending = false;

        // 进程可能已经是 null（重复 stop，或 start 从未成功）——
        // 直接访问 .killed 会抛空指针
        if (!canStopService(!!this.serviceProcess, this.serviceProcess?.killed)) {
            this.serviceProcess = null;
            this.retryTimeOut = INITIAL_RETRY_DELAY;
            this.hostChangeCallback?.(null);
            return;
        }

        try {
            this.serviceProcess.removeAllListeners();
            this.serviceProcess.kill();
        } catch (e) {
            console.log("停止服务子进程失败", e);
        } finally {
            this.serviceProcess = null;
            this.retryTimeOut = INITIAL_RETRY_DELAY;
            this.hostChangeCallback?.(null);
        }
    }
}

interface IServiceData {
    instance: ServiceInstance;
    host: string | null;
}

class ServiceManager {
    private windowManager: IWindowManager;
    private serviceMap = new Map<ServiceName, IServiceData>();


    private addService(serviceName: ServiceName) {
        const instance = new ServiceInstance(serviceName, serviceName);
        this.serviceMap.set(serviceName, { instance, host: null });
        instance.onHostChange((host) => {
            const mainWindow = this.windowManager?.mainWindow;
            if (mainWindow) {
                mainWindow.webContents.send("@shared/service-manager/host-changed", serviceName, host);
            }
            this.serviceMap.get(serviceName).host = host;
        });

        return instance;
    }

    startService(serviceName: ServiceName) {
        this.serviceMap.get(serviceName)?.instance?.start?.();
    }

    stopService(serviceName: ServiceName) {
        this.serviceMap.get(serviceName)?.instance?.stop?.();
    }

    setup(windowManager: IWindowManager) {
        this.windowManager = windowManager;

        app.on("before-quit", () => {
            if (!windowManager.mainWindow?.isDestroyed()) {
                this.serviceMap.forEach((val) => {
                    val.instance.stop();
                });
            }
        });

        // put services here
        this.addService(ServiceName.RequestForwarder).start();


        ipcMain.handle("@shared/service-manager/get-service-hosts", () => {
            const serviceHosts: Record<string, string> = {};
            this.serviceMap.forEach((val, key) => {
                if (val.host) {
                    serviceHosts[key] = val.host;
                }
            });
            return serviceHosts;
        });


    }
}


export default new ServiceManager();
