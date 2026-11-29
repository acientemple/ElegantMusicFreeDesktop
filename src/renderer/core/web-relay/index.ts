/**
 * 桌面版 → Web 服务端的「插件调用中继」客户端。
 *
 * ## 背景
 *
 * 网页版部署在 Render 免费层（新加坡），插件是在**服务端**跑的，
 * 而网易云 / 酷狗会对海外 IP 风控（网易云 `code=-462`、酷狗返回空）。
 * 于是网页版里「搜索完整播放版本」永远只剩 QQ 音乐一个来源。
 *
 * 桌面端在国内，插件全都正常。所以桌面端启动时向服务端登记，
 * 服务端遇到本地跑不出结果的插件调用时，把任务交回给桌面端执行。
 *
 * ## 行为
 *
 * - 没配 `webServer.url`：不启动（与歌单推送一致）
 * - 服务端不可达 / 休眠：每隔几秒重试，不影响应用本身
 * - 桌面端关机：服务端自然就找不到中继，退回原来的行为
 *
 * 详见 `src/server/relay.ts`。
 */

import { getJson, postJson } from "@/common/http-request";
import { delay } from "@/common/time-util";
import AppConfig from "@shared/app-config/renderer";
import PluginManager from "@shared/plugin-manager/renderer";
import { getWebServerUrl } from "@renderer/core/web-sync";

/** 服务端下发的任务 */
interface IRelayTask {
    id: string;
    hash: string;
    platform: string;
    method: string;
    args: any[];
}

let started = false;

/** 启动中继客户端 */
export function setupWebRelay(): void {
    if (started) {
        return;
    }
    started = true;
    void run();
}

/** 读配置里的中继令牌 */
function getRelayToken(): string {
    return (AppConfig.getConfig("webServer.token") ?? "").trim();
}

async function run(): Promise<void> {
    const url = getWebServerUrl();
    if (!url) {
        return;
    }
    const token = getRelayToken();

    /* 登记自己 */
    try {
        await postJson(`${url}/api/relay/register`, { token });
        console.log("[web-relay] 已向服务端登记");
    } catch (e) {
        // 服务端还没起 / 令牌不对：不影响应用本身，继续重试
        console.log("[web-relay] 登记失败，稍后重试", e);
    }

    for (;;) {
        try {
            const payload = await getJson<{ task?: IRelayTask | null }>(
                `${url}/api/relay/poll?token=${encodeURIComponent(token)}`,
            );
            const task = payload?.task;
            if (task) {
                await execute(url, token, task);
            } else {
                await delay(2000);
            }
        } catch (e) {
            // 204 之外的异常：服务端休眠 / 网络不通 / 令牌不对
            await delay(5000);
        }
    }
}

/** 执行一个任务并把结果回传服务端 */
async function execute(
    url: string,
    token: string,
    task: IRelayTask,
): Promise<void> {
    let result: any = null;
    let error: string | undefined;
    try {
        result = await (PluginManager.callPluginDelegateMethod as any)(
            { platform: task.platform, hash: task.hash },
            task.method,
            ...(task.args ?? []),
        );
    } catch (e: any) {
        error = String(e?.message || e);
    }
    try {
        await postJson(`${url}/api/relay/result`, {
            token,
            id: task.id,
            result,
            error,
        });
    } catch (e) {
        console.log("[web-relay] 回传结果失败", e);
    }
}
