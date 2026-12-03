/**
 * 音源健康探测编排（主进程）。
 *
 * 启动时与每 5 分钟探测各取链上游的可用性，结果供插件与 UI 读取。
 * 探测走主进程 axios，会经过 proxy-config 的域名分流拦截器（国内域名直连）。
 *
 * 探测 URL 使用真实存在的曲目 ID；单个 ID 失效会造成误判，
 * 因此每个源最多尝试 2 个 ID，任一成功即视为健康。
 */
import axios from "axios";
import logger from "@shared/logger/main";
import {
    createSourceHealth,
    healthSnapshot,
    rankSources,
    recordProbe,
    type SourceId,
    type ISourceHealth,
} from "./pure.ts";

/** 探测间隔：5 分钟 */
const PROBE_INTERVAL_MS = 5 * 60 * 1000;
/** 单次探测超时 */
const PROBE_TIMEOUT_MS = 8000;

/** 探测目标定义 */
const PROBES: Record<SourceId, string[]> = {
    // 探测 ID 必须选实测确实可播的曲目，否则会把健康的上游误判为失效。
    // 2026-12-03 实测：003MknNc2PYMcn 已无可用音源（各档均 110000）；
    // 004Z8Ihr0JIu5s（七里香）q4/q6/q8 均返回有效直链，用它作探针。
    vkeys: [
        "https://api.vkeys.cn/music/tencent/song/link?mid=004Z8Ihr0JIu5s&quality=4",
    ],
    "kuwo-openapi": [
        "https://www.kuwo.cn/openapi/v1/www/music/playUrl?mid=181394&type=music&httpsStatus=1",
        "https://www.kuwo.cn/openapi/v1/www/music/playUrl?mid=1318744&type=music&httpsStatus=1",
    ],
    meting: [
        "https://api.injahow.cn/meting/?type=song&id=004Z8Ihr0JIu5s&server=tencent",
    ],
};

/** 各源状态 */
const states: Record<SourceId, ISourceHealth> = {
    vkeys: createSourceHealth("vkeys"),
    "kuwo-openapi": createSourceHealth("kuwo-openapi"),
    meting: createSourceHealth("meting"),
};

/** 定时器句柄 */
let timer: ReturnType<typeof setInterval> | null = null;

/** 判定响应是否表示健康 */
function isHealthyResponse(id: SourceId, data: unknown): boolean {
    if (id === "vkeys") {
        const d = data as { code?: number; data?: { url?: string } };
        return d?.code === 0 && !!d.data?.url;
    }
    if (id === "kuwo-openapi") {
        const d = data as { code?: number; data?: { url?: string } };
        return d?.code === 0 && !!(d.data?.url || (d as { url?: string }).url);
    }
    // meting 返回数组，含 url 即健康
    return Array.isArray(data) && data.some((item) => !!(item as { url?: string })?.url);
}

/** 探测单个源（返回是否成功） */
async function probeSource(id: SourceId): Promise<{ ok: boolean; error?: string }> {
    const urls = PROBES[id];
    let lastError = "无探测目标";

    for (const url of urls) {
        try {
            const res = await axios.get(url, {
                timeout: PROBE_TIMEOUT_MS,
                headers: {
                    "user-agent":
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36",
                    referer:
                        id === "kuwo-openapi" ? "https://www.kuwo.cn/" : "https://y.qq.com/",
                },
                proxy: false, // 探测目标均为国内域名，强制直连
            });
            if (isHealthyResponse(id, res.data)) {
                return { ok: true };
            }
            const d = res.data as { code?: number; message?: string; msg?: string };
            lastError = d?.message || d?.msg || `响应不可用 (code=${d?.code})`;
        } catch (e) {
            lastError = (e as Error)?.message || "请求异常";
        }
    }
    return { ok: false, error: lastError };
}

/** 执行一次完整探测 */
export async function runHealthProbe(): Promise<void> {
    const now = Date.now();
    await Promise.all(
        (Object.keys(states) as SourceId[]).map(async (id) => {
            const result = await probeSource(id);
            states[id] = recordProbe(states[id], result.ok, now, result.error);
            logger.logInfo("[source-health] 探测完成", {
                source: id,
                healthy: result.ok,
                error: result.error,
            });
        }),
    );
}

/** 启动定时探测（立即探测一次） */
export function startHealthProbe(): void {
    void runHealthProbe();
    if (!timer) {
        timer = setInterval(() => void runHealthProbe(), PROBE_INTERVAL_MS);
    }
}

/** 停止定时探测 */
export function stopHealthProbe(): void {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}

/** 当前健康快照 */
export function getSourceHealth() {
    return healthSnapshot(states);
}

/** 按健康度排序的取链源顺序（供插件使用） */
export function getRankedSources(): SourceId[] {
    return rankSources(states);
}
