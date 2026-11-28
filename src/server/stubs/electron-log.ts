/**
 * electron-log 替身。
 *
 * 服务端没有 Electron 的日志落盘通道，换成 console 输出。
 * Web 版服务端构建时把 `electron-log/main` 别名指向本文件。
 */

function write(level: string, args: unknown[]) {
    const fn =
        level === "error"
            ? console.error
            : level === "warn"
                ? console.warn
                : console.log;
    fn(`[${level}]`, ...args);
}

const log = {
    error: (...args: unknown[]) => write("error", args),
    warn: (...args: unknown[]) => write("warn", args),
    info: (...args: unknown[]) => write("info", args),
    verbose: (...args: unknown[]) => write("verbose", args),
    debug: (...args: unknown[]) => write("debug", args),
    silly: (...args: unknown[]) => write("silly", args),
    log: (...args: unknown[]) => write("info", args),
    transports: {
        file: {
            level: false as const,
        },
        console: {
            level: "info" as const,
        },
    },
    initialize: (): void => undefined,
    scope: () => log,
    create: () => log,
};

export default log;
