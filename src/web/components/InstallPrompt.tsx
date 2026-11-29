/**
 * 「添加到主屏幕」的引导。
 *
 * iOS Safari 没有 `beforeinstallprompt`（那是 Chromium 的 API），
 * 只能自己做一条提示，告诉用户走「分享 → 添加到主屏幕」。
 *
 * 为什么要引导：
 * - 只有添加到主屏的 PWA 才是全屏无地址栏的，体感才像本地 App
 * - Safari 标签页 7 天不访问会清掉 ITP 存储（IndexedDB 可能一起没），
 *   而 PWA 有存储豁免
 *
 * 显示条件：iOS + Safari + 还没添加到主屏 + 用户没关掉过。
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import SvgAsset from "@/renderer/components/SvgAsset";

import "./InstallPrompt.scss";

/** 用户关掉提示的标记 */
const DISMISS_FLAG = "musicfree-web.install-prompt-dismissed";

/** 是不是 iOS / iPadOS */
function isIOS(): boolean {
    if (typeof navigator === "undefined") {
        return false;
    }
    const ua = navigator.userAgent;
    const isIOSDevice = /iPad|iPhone|iPod/.test(ua);
    // iPadOS 13+ 桌面版 UA 伪装成 Mac，用触摸点数区分
    const isIPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    return isIOSDevice || isIPadOS;
}

/** 已经以独立应用的方式运行了 */
function isStandalone(): boolean {
    if (typeof window === "undefined") {
        return false;
    }
    if (
        window.matchMedia?.("(display-mode: standalone)")?.matches ||
        window.matchMedia?.("(display-mode: fullscreen)")?.matches
    ) {
        return true;
    }
    // iOS Safari 专有
    return (window.navigator as any).standalone === true;
}

export default function InstallPrompt() {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        if (!isIOS() || isStandalone()) {
            return;
        }
        if (localStorage.getItem(DISMISS_FLAG)) {
            return;
        }
        setVisible(true);
    }, []);

    if (!visible) {
        return null;
    }

    return (
        <div className="web-install-prompt">
            <div className="web-install-prompt-icon">
                <SvgAsset iconName="logo"></SvgAsset>
            </div>
            <div className="web-install-prompt-body">
                <div className="web-install-prompt-title">
                    {t("web.install_prompt_title")}
                </div>
                <div className="web-install-prompt-desc">
                    {t("web.install_prompt_desc")}
                </div>
            </div>
            <div
                className="web-install-prompt-close"
                role="button"
                title={t("common.close")}
                onClick={() => {
                    localStorage.setItem(DISMISS_FLAG, "1");
                    setVisible(false);
                }}
            >
                <SvgAsset iconName="x-mark"></SvgAsset>
            </div>
        </div>
    );
}
