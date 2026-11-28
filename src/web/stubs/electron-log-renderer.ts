/**
 * `electron-log/renderer` 的 Web 版替身。
 *
 * 桌面版的渲染进程直接 import electron-log/renderer 打日志，
 * 浏览器里没有这个模块，webpack 把它 alias 到这里。
 */

type LogFn = (...args: any[]) => void;

const noop: LogFn = () => undefined;

const log = {
    error: (...args: any[]) => console.error("[web]", ...args),
    warn: (...args: any[]) => console.warn("[web]", ...args),
    info: (...args: any[]) => console.info("[web]", ...args),
    log: (...args: any[]) => console.log("[web]", ...args),
    debug: noop,
    verbose: noop,
    silly: noop,
    initialize: (): void => undefined,
    transports: {
        file: { level: false as const },
        console: { level: "info" as const },
    },
};

export default log;
