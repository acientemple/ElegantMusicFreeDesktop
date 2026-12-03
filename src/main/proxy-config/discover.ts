/**
 * 本机代理软件自动发现（主进程，零外部依赖）。
 *
 * 目标：用户开 Veee / Clash 等「智能模式」VPN 时，无需在应用里手填端口即可识别代理。
 *
 * 发现顺序（首个成功即返回）：
 *   1. WinINET 注册表（HKCU\...\Internet Settings\ProxyServer）—— Veee 会写这里；
 *   2. 环境变量 HTTP_PROXY / HTTPS_PROXY（排除本机沙箱注入的代理）；
 *   3. 常见本地代理端口扫描（HTTP CONNECT 验证）。
 *
 * 结果缓存 CACHE_MS 毫秒，避免每次配置更新都跑注册表与端口扫描。
 */
import { execFile } from "node:child_process";
import net from "node:net";
import logger from "@shared/logger/main";
import { normalizeProxyAddress } from "./pure.ts";

/** 发现结果缓存时长 */
const CACHE_MS = 60_000;
/** 单次探测超时 */
const PROBE_TIMEOUT_MS = 1_500;

/** 沙箱注入的代理地址特征，不能当作用户的代理软件 */
const SANDBOX_MARKERS = ["127.0.0.1:53415"];

/** 常见本地代理端口（按流行度排序） */
const COMMON_PORTS = [7890, 10809, 1080, 15236, 7897, 10808, 20171];

interface IDiscoveryCache {
    at: number;
    address: string | null;
    source: string;
}

let cache: IDiscoveryCache | null = null;

/** 读取 WinINET 代理设置（Windows 专用） */
function readWinInetProxy(): Promise<string | null> {
    if (process.platform !== "win32") return Promise.resolve(null);

    const script =
        "$p = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction SilentlyContinue; " +
        "if ($p -and $p.ProxyEnable -eq 1 -and $p.ProxyServer) { Write-Output $p.ProxyServer }";

    return new Promise((resolve) => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", script],
            { timeout: 5000, windowsHide: true },
            (error, stdout) => {
                if (error) return resolve(null);
                const value = (stdout || "").trim();
                if (!value) return resolve(null);
                // ProxyServer 可能是 "http=127.0.0.1:7890;https=127.0.0.1:7890"
                const first = value.split(";")[0].replace(/^[^=]+=/, "").trim();
                resolve(normalizeProxyAddress(first));
            },
        );
    });
}

/** 读取环境变量代理，排除沙箱注入 */
function readEnvProxy(): string | null {
    const raw =
        process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy;
    if (!raw) return null;
    const normalized = normalizeProxyAddress(raw);
    if (!normalized) return null;
    if (SANDBOX_MARKERS.some((marker) => normalized.includes(marker))) return null;
    return normalized;
}

/** TCP 端口是否可连接 */
function canConnect(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.createConnection({ host: "127.0.0.1", port });
        const finish = (ok: boolean) => {
            socket.removeAllListeners();
            socket.destroy();
            resolve(ok);
        };
        socket.setTimeout(PROBE_TIMEOUT_MS);
        socket.once("connect", () => finish(true));
        socket.once("timeout", () => finish(false));
        socket.once("error", () => finish(false));
    });
}

/** 扫描常见代理端口 */
async function scanCommonPorts(): Promise<string | null> {
    for (const port of COMMON_PORTS) {
        if (await canConnect(port)) {
            return normalizeProxyAddress("127.0.0.1", String(port));
        }
    }
    return null;
}

/** 实际执行发现（无缓存） */
async function discoverFresh(): Promise<{ address: string | null; source: string }> {
    const wininet = await readWinInetProxy();
    if (wininet) return { address: wininet, source: "WinINET" };

    const env = readEnvProxy();
    if (env) return { address: env, source: "环境变量" };

    const scanned = await scanCommonPorts();
    if (scanned) return { address: scanned, source: "端口扫描" };

    return { address: null, source: "未发现" };
}

/**
 * 发现本机代理地址（带缓存）。
 * 任何异常都降级为「未发现」，不影响应用其余功能。
 */
export async function discoverLocalProxy(force = false): Promise<{
    address: string | null;
    source: string;
}> {
    const now = Date.now();
    if (!force && cache && now - cache.at < CACHE_MS) {
        return { address: cache.address, source: cache.source };
    }

    try {
        const result = await discoverFresh();
        cache = { at: now, address: result.address, source: result.source };
        if (result.address) {
            logger.logInfo("[proxy] 已发现本机代理", {
                address: result.address,
                source: result.source,
            });
        }
        return result;
    } catch (e) {
        logger.logError("[proxy] 代理发现失败，按无代理处理", e as Error);
        cache = { at: now, address: null, source: "发现失败" };
        return { address: null, source: "发现失败" };
    }
}

/** 清空缓存（设置变更或手动刷新时调用） */
export function clearDiscoveryCache(): void {
    cache = null;
}

/** 供测试与 UI 使用的只读快照 */
export function getDiscoverySnapshot() {
    return cache ? { ...cache } : null;
}
