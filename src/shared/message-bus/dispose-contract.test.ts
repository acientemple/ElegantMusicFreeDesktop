/**
 * dispose 契约 / 幂等逻辑 —— 真实实现的行为单测。
 *
 * 背景（见 docs/desktop-audit.md 2.5 节）：
 *   P2 修复了五处监听器泄漏，但当时只给「订阅登记表」补了纯逻辑单测，
 *   另有一个独立脚本用 Web 版 messageBus 验证 7 项契约。
 *   桌面 preload 的 onCommand/offCommand、主进程 setup() 幂等 / destroy()、
 *   扩展 preload 的 pingTimer 清理这三处**真实实现**一直没有单测。
 *
 * 这里用 Node 22 的 module.registerHooks 把 electron 与纯类型模块替换成
 * 轻量 stub，直接 import 真实实现来跑行为断言 —— 不复制逻辑、不改生产代码。
 * 每个测试文件由 node --test 起在独立进程里，钩子不会污染其它测试。
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import * as nodeModule from "node:module";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// @types/node@20 没有 Node 22 的 registerHooks 声明，显式取成 any。
const registerHooks = (nodeModule as any).registerHooks as (hooks: any) => void;

// npm test 从仓库根运行（tsconfig 是 module:commonjs，不能用 import.meta / 顶层 await）。
const srcRoot = path.resolve(process.cwd(), "src");

/** 纯类型模块（只有 .d.ts）里被当作值导入的类型名，运行时用不到 */
const typeStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export const IAppState = undefined, ICommand = undefined, " +
            "IPortMessage = undefined, IWindowManager = undefined, " +
            "IWindowEvents = undefined, IAppConfig = undefined;",
    );

const electronStub =
    "data:text/javascript," +
    encodeURIComponent(`
export const __state = {
  ipcMainListeners: new Map(),
  ipcRendererListeners: new Map(),
  exposed: {},
  ipcOn: 0,
  ipcRemove: 0,
};
export const ipcMain = {
  on(ch, cb) {
    __state.ipcOn++;
    if (!__state.ipcMainListeners.has(ch)) __state.ipcMainListeners.set(ch, new Set());
    __state.ipcMainListeners.get(ch).add(cb);
  },
  removeListener(ch, cb) {
    __state.ipcRemove++;
    __state.ipcMainListeners.get(ch)?.delete(cb);
  },
};
export const ipcRenderer = {
  on(ch, cb) {
    if (!__state.ipcRendererListeners.has(ch)) __state.ipcRendererListeners.set(ch, new Set());
    __state.ipcRendererListeners.get(ch).add(cb);
  },
  send() {},
};
export const contextBridge = {
  exposeInMainWorld(name, mod) { __state.exposed[name] = mod; },
};
export class BrowserWindow {}
export class MessageChannelMain { port1 = {}; port2 = {}; }
`);

const globalContextStub =
    "data:text/javascript," +
    encodeURIComponent(
        "export function getGlobalContext() { return { platform: 'win32' }; }",
    );

// strip-only 模式不支持 TS enum，常量模块给等价运行时值
const constantStub =
    "data:text/javascript," +
    encodeURIComponent(`
export const PlayerState = { None: 'None', Playing: 'Playing', Paused: 'Paused' };
export const RepeatMode = { Loop: 'LOOP', Queue: 'QUEUE', Shuffle: 'SHUFFLE' };
export const localPluginName = '本地';
export const timeStampSymbol = Symbol.for('time-stamp');
export const sortIndexSymbol = Symbol.for('sort-index');
`);

const specMocks = new Map<string, string>([
    ["electron", electronStub],
    ["@shared/global-context/preload", globalContextStub],
    ["@/common/constant", constantStub],
]);

function aliasBase(specifier: string): string | null {
    if (specifier.startsWith("@/")) return path.join(srcRoot, specifier.slice(2));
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
            // 只剩 .d.ts 的纯类型模块
            return { url: typeStub, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});

// preload/main.ts 顶层会写 window.__extPorts
Object.defineProperty(globalThis, "window", {
    value: {},
    configurable: true,
    writable: true,
});

const url = (rel: string) => pathToFileURL(path.join(srcRoot, rel)).href;

type IAnyFn = (...args: any[]) => void;

interface IStubState {
    ipcMainListeners: Map<string, Set<IAnyFn>>;
    ipcRendererListeners: Map<string, Set<IAnyFn>>;
    exposed: Record<string, any>;
    ipcOn: number;
    ipcRemove: number;
}

let state: IStubState;
let mainBus: any;
let mainMod: any;
let extMod: any;

// 钩子是同步注册的，但模块加载要等 before 里完成
// （tsconfig module=commonjs 不支持顶层 await）。
before(async () => {
    state = (await import(electronStub)).__state as IStubState;
    mainBus = (await import(url("shared/message-bus/main.ts"))).default;

    // 让 preload 模块被加载（顶层注册 ipcRenderer 监听 + 暴露 contextBridge）
    await import(url("shared/message-bus/preload/main.ts"));
    await import(url("shared/message-bus/preload/extension.ts"));

    mainMod = state.exposed["@shared/message-bus/main"];
    extMod = state.exposed["@shared/message-bus/extension"];
});

/** 每个用例用独立命令名，避免共享 ee 造成串扰 */
let seq = 0;
const uniq = (tag: string) => `__dispose_${tag}_${++seq}`;

/** 造一个够 setup() 用的假 windowManager，并记录 on/off 配对 */
function makeWindowManager() {
    const listeners = new Map<string, Set<IAnyFn>>();
    let onCalls = 0;
    let offCalls = 0;
    return {
        mainWindow: null as unknown,
        getExtensionWindows: (): unknown[] => [],
        on(evt: string, cb: IAnyFn) {
            onCalls++;
            if (!listeners.has(evt)) listeners.set(evt, new Set());
            listeners.get(evt).add(cb);
        },
        off(evt: string, cb: IAnyFn) {
            offCalls++;
            listeners.get(evt)?.delete(cb);
        },
        get onCalls() {
            return onCalls;
        },
        get offCalls() {
            return offCalls;
        },
        get liveCount() {
            let n = 0;
            for (const set of listeners.values()) n += set.size;
            return n;
        },
    };
}

function fireSyncAppState(patch: Record<string, unknown>) {
    const set = state.ipcMainListeners.get("@shared/message-bus/sync-app-state");
    for (const cb of set ?? []) cb(null, patch);
}

/* ------------------------------------------------------------------ *
 * A. 桌面 preload：onCommand / offCommand 契约
 * ------------------------------------------------------------------ */

describe("桌面 preload 命令订阅（真实实现）", () => {
    it("同一回调对同一命令重复注册只留一份", () => {
        const cmd = uniq("dedupe");
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainMod.onCommand(cmd, cb);
        mainMod.onCommand(cmd, cb);
        mainMod.sendCommand(cmd);
        assert.equal(hits, 1);
        mainMod.offCommand(cmd, cb);
    });

    it("off 之后命令不再触发", () => {
        const cmd = uniq("off");
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainMod.onCommand(cmd, cb);
        mainMod.sendCommand(cmd);
        mainMod.offCommand(cmd, cb);
        mainMod.sendCommand(cmd);
        assert.equal(hits, 1);
    });

    it("off 只影响指定的回调", () => {
        const cmd = uniq("off-one");
        let a = 0;
        let b = 0;
        const cbA = () => {
            a++;
        };
        const cbB = () => {
            b++;
        };
        mainMod.onCommand(cmd, cbA);
        mainMod.onCommand(cmd, cbB);
        mainMod.offCommand(cmd, cbA);
        mainMod.sendCommand(cmd);
        assert.equal(a, 0);
        assert.equal(b, 1);
        mainMod.offCommand(cmd, cbB);
    });

    it("off 未注册过的回调不会误伤已注册的", () => {
        const cmd = uniq("off-unknown");
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainMod.onCommand(cmd, cb);
        mainMod.offCommand(cmd, (): void => undefined);
        mainMod.sendCommand(cmd);
        assert.equal(hits, 1);
        mainMod.offCommand(cmd, cb);
    });

    it("重复 off 安全、off 后可重新注册", () => {
        const cmd = uniq("reoff");
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainMod.onCommand(cmd, cb);
        mainMod.offCommand(cmd, cb);
        assert.doesNotThrow(() => {
            mainMod.offCommand(cmd, cb);
            mainMod.offCommand(cmd, cb);
        });
        mainMod.onCommand(cmd, cb);
        mainMod.sendCommand(cmd);
        assert.equal(hits, 1, "重新注册后应再次生效");
        mainMod.offCommand(cmd, cb);
    });

    it("命令名隔离：注册 A 不会被 B 的消息触发", () => {
        const cmdA = uniq("iso-a");
        const cmdB = uniq("iso-b");
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainMod.onCommand(cmdA, cb);
        mainMod.sendCommand(cmdB);
        assert.equal(hits, 0);
        mainMod.sendCommand(cmdA);
        assert.equal(hits, 1);
        mainMod.offCommand(cmdA, cb);
    });

    it("回调能收到 data 与来源 from", () => {
        const cmd = uniq("args");
        let received: unknown[] = [];
        const cb = (data: unknown, from: unknown) => {
            received = [data, from];
        };
        mainMod.onCommand(cmd, cb);
        mainMod.sendCommand(cmd, { foo: 1 });
        assert.deepEqual(received[0], { foo: 1 });
        assert.equal(received[1], -1, "sendCommand 发出的来源为 -1");
        mainMod.offCommand(cmd, cb);
    });
});

/* ------------------------------------------------------------------ *
 * B. 主进程 messageBus：setup() 幂等 / destroy() / offAppStateChange
 * ------------------------------------------------------------------ */

describe("主进程 messageBus（真实实现）", () => {
    it("重复 setup 不累积 WindowCreated 监听", () => {
        const wm = makeWindowManager();
        mainBus.setup(wm);
        mainBus.setup(wm);
        mainBus.setup(wm);
        assert.equal(wm.liveCount, 1, "三次 setup 后仍只有一份有效监听");
        assert.equal(wm.onCalls, 3);
        assert.equal(wm.offCalls, 2, "后两次 setup 各先拆掉上一轮");
        mainBus.destroy();
        assert.equal(wm.liveCount, 0, "destroy 后应全部拆除");
    });

    it("重复 setup 不累积 ipcMain 的 sync-app-state 监听", () => {
        const wm = makeWindowManager();
        mainBus.setup(wm);
        mainBus.setup(wm);
        const set = state.ipcMainListeners.get("@shared/message-bus/sync-app-state");
        assert.equal(set?.size, 1, "只应保留一份 ipcMain 监听");
        mainBus.destroy();
    });

    it("destroy 幂等，且拆除后不再响应状态同步", () => {
        const wm = makeWindowManager();
        mainBus.setup(wm);
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainBus.onAppStateChange(cb);
        fireSyncAppState({ playerState: "Playing" });
        assert.equal(hits, 1);

        assert.doesNotThrow(() => {
            mainBus.destroy();
            mainBus.destroy();
        });
        // 移除的是 ipcMain 监听，ee 上的状态订阅仍可能触发；
        // 这里只验证 destroy 不抛错且 ipcMain 监听已清空
        const set = state.ipcMainListeners.get("@shared/message-bus/sync-app-state");
        assert.equal(set?.size, 0);
        mainBus.offAppStateChange(cb);
    });

    it("offAppStateChange 后不再收到状态变更", () => {
        const wm = makeWindowManager();
        mainBus.setup(wm);
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainBus.onAppStateChange(cb);
        fireSyncAppState({ playerState: "Playing" });
        mainBus.offAppStateChange(cb);
        fireSyncAppState({ playerState: "Paused" });
        assert.equal(hits, 1);
        mainBus.destroy();
    });

    it("setup 幂等后状态变更仍只处理一次", () => {
        const wm = makeWindowManager();
        mainBus.setup(wm);
        mainBus.setup(wm);
        let hits = 0;
        const cb = () => {
            hits++;
        };
        mainBus.onAppStateChange(cb);
        fireSyncAppState({ playerState: "Playing" });
        assert.equal(hits, 1, "重复 setup 不应让状态被处理两次");
        mainBus.offAppStateChange(cb);
        mainBus.destroy();
    });

    it("destroy 时单条 teardown 抛错不影响其余的", () => {
        const wm = makeWindowManager();
        // 让 windowManager.off 抛错，验证 destroy 的 try/catch 兜住并继续拆 ipcMain
        wm.off = () => {
            throw new Error("boom");
        };
        mainBus.setup(wm);
        const setBefore = state.ipcMainListeners.get(
            "@shared/message-bus/sync-app-state",
        );
        assert.equal(setBefore?.size, 1);
        assert.doesNotThrow(() => mainBus.destroy());
        assert.equal(
            state.ipcMainListeners.get("@shared/message-bus/sync-app-state")?.size,
            0,
            "即使前一条 teardown 抛错，ipcMain 监听仍应被拆掉",
        );
    });
});

/* ------------------------------------------------------------------ *
 * C. 扩展 preload：pingTimer 清理与端口重建
 * ------------------------------------------------------------------ */

describe("扩展 preload 端口重建（真实实现）", () => {
    /** 替换全局定时器，返回调用记录；用完必须恢复 */
    function withFakeTimers(run: (log: {
        intervals: unknown[];
        cleared: unknown[];
    }) => void) {
        const log = { intervals: [] as unknown[], cleared: [] as unknown[] };
        const realSet = globalThis.setInterval;
        const realClear = globalThis.clearInterval;
        let id = 0;
        (globalThis as any).setInterval = () => {
            const token = { id: ++id };
            log.intervals.push(token);
            return token;
        };
        (globalThis as any).clearInterval = (token: unknown) => {
            log.cleared.push(token);
        };
        try {
            run(log);
        } finally {
            (globalThis as any).setInterval = realSet;
            (globalThis as any).clearInterval = realClear;
        }
        return log;
    }

    function makePort() {
        return {
            posted: [] as unknown[],
            closed: false,
            onmessage: null as IAnyFn | null,
            postMessage(msg: unknown) {
                this.posted.push(msg);
            },
            close() {
                this.closed = true;
            },
        };
    }

    function firePort(port: ReturnType<typeof makePort>) {
        const handlers = state.ipcRendererListeners.get("port") ?? new Set<IAnyFn>();
        // 两个 preload 都监听 "port"：扩展版只用 e.ports，
        // 桌面版还要读第二个参数 message.type。传一个不存在的 unmount
        // 让桌面版走 no-op 分支，不污染它的 extPorts。
        for (const cb of handlers) {
            cb({ ports: [port] }, { type: "unmount", payload: -1 });
        }
    }

    it("第二次 port 事件会先清掉旧定时器再建新的", () => {
        const port1 = makePort();
        const port2 = makePort();
        const log = withFakeTimers(() => {
            firePort(port1);
            firePort(port2);
        });
        assert.equal(log.intervals.length, 2, "两次 port 各建一个定时器");
        assert.ok(log.cleared.length >= 1, "重建前应清掉旧定时器");
        assert.deepEqual(log.cleared[0], log.intervals[0], "清掉的应是第一个");
        assert.equal(port1.closed, true, "旧端口应被关闭");
    });

    it("收到 ping 后停掉 pingTimer 并 flushed 缓存消息", () => {
        const port = makePort();
        const log = withFakeTimers(() => {
            firePort(port);
            // 未连接时发命令会进缓存
            extMod.sendCommand("__dispose_ping_cmd");
            // 模拟主窗口回 ping
            port.onmessage?.({ data: { type: "ping" } });
        });
        assert.ok(log.cleared.length >= 1, "ping 后应停掉定时器");
        assert.ok(
            port.posted.some((m: any) => m?.type === "command"),
            "缓存的命令应在连上后发出",
        );
    });
});
