import { session } from "electron";

import logger from "@shared/logger/main";

import { collapseMediaTypes, decidePermission, describeDenial } from "./pure";

/**
 * 权限处理的 I/O 层：把纯逻辑策略接到 Electron 的两个处理器上。
 *
 * 为什么两个都要设（Electron 25 的类型定义与官方文档都明说了）：
 *   - `setPermissionCheckHandler` 处理「检查」，返回布尔值。
 *     `navigator.mediaDevices.getUserMedia` 等多数 Web API 是**先做权限检查**，
 *     检查被拒才会发起请求。
 *   - `setPermissionRequestHandler` 处理「请求」，
 *     Chromium 在检查通过后仍会来要一次授权。
 *
 * 两个 details 的字段并不相同（照抄会踩坑）：
 *   - 检查处理器 `PermissionCheckHandlerHandlerDetails.mediaType`：
 *     单数，`'video' | 'audio' | 'unknown'`；
 *   - 请求处理器 `PermissionRequestHandlerHandlerDetails.mediaTypes`：
 *     数组，`Array<'video' | 'audio'>`，可能同时含 video 与 audio。
 *   - 两者都有必填的 `isMainFrame: boolean`。
 */

/**
 * 安装权限处理器。
 *
 * 调用时机：app.whenReady 之后（defaultSession 可用）。
 */
export function setupPermissionHandlers() {
    const ses = session.defaultSession;

    // 权限检查：getUserMedia 等 API 在这里被问「能不能给」
    ses.setPermissionCheckHandler(
        (_webContents, permission, requestingOrigin, details) => {
            const mediaType = details?.mediaType;
            const decision = decidePermission({
                permission,
                requestingOrigin: requestingOrigin || details?.requestingUrl,
                mediaType,
                isMainFrame: details?.isMainFrame,
            });

            if (decision === "deny") {
                logger.logInfo(
                    describeDenial({
                        permission,
                        requestingOrigin:
                            requestingOrigin || details?.requestingUrl,
                        mediaType,
                    }),
                );
            }
            return decision === "allow";
        },
    );

    // 权限请求：检查放行后，Chromium 仍会来要一次授权
    ses.setPermissionRequestHandler(
        (webContents, permission, callback, details) => {
            const mediaType =
                permission === "media" || permission === "display-capture"
                    ? collapseMediaTypes(details?.mediaTypes)
                    : undefined;

            const decision = decidePermission({
                permission,
                requestingOrigin:
                    details?.requestingUrl || webContents?.getURL(),
                mediaType,
                isMainFrame: details?.isMainFrame,
            });

            if (decision === "deny") {
                logger.logInfo(
                    describeDenial({
                        permission,
                        requestingOrigin:
                            details?.requestingUrl || webContents?.getURL(),
                        mediaType,
                    }),
                );
            }
            callback(decision === "allow");
        },
    );

    logger.logInfo("权限处理器已安装：默认拒绝，仅放行主框架的麦克风权限");
}
