/**
 * 「Last.fm Scrobble」设置项（自包含）。
 *
 * 用户自带 API Key / Secret（BYOK，不内置任何应用级凭据），
 * 走桌面授权三段式：拿 token → 系统浏览器授权 → 换 session key。
 * 也允许直接粘贴 session key（高级用户兜底）。
 *
 * 只在设置页做配置与授权交互；播放上报链路在
 * src/renderer/core/lastfm-scrobbler，完全旁路监听、不碰音频链路。
 */

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import CheckBoxSettingItem from "../CheckBoxSettingItem";
import InputSettingItem from "../InputSettingItem";
import useAppConfig from "@/hooks/useAppConfig";
import {
    beginLastFmAuthorization,
    completeLastFmAuthorization,
    disconnectLastFm,
    useLastFmPhase,
} from "@renderer/core/lastfm-scrobbler";

import "./index.scss";

export default function LastFmSettingItem() {
    const { t } = useTranslation();
    const enabled = !!useAppConfig("lastfm.enabled");
    const phase = useLastFmPhase();
    const prevPhase = useRef(phase.phase);

    useEffect(() => {
        if (prevPhase.current !== "connected" && phase.phase === "connected") {
            toast.success(t("settings.network.lastfm_toast_connected"));
        }
        prevPhase.current = phase.phase;
    }, [phase.phase, t]);

    useEffect(() => {
        if (!phase.lastError) {
            return;
        }
        if (phase.lastError === "missing-credentials") {
            toast.error(t("settings.network.lastfm_toast_missing_credentials"));
        } else if (phase.lastError === "no-pending-token") {
            toast.error(t("settings.network.lastfm_toast_no_pending"));
        } else {
            toast.error(
                t("settings.network.lastfm_toast_failed", {
                    reason: phase.lastError,
                }),
            );
        }
    }, [phase.lastError, t]);

    const statusText =
        phase.phase === "connected"
            ? t("settings.network.lastfm_status_connected", {
                name: phase.username || "-",
            })
            : phase.phase === "awaiting-authorization"
                ? t("settings.network.lastfm_status_pending")
                : t("settings.network.lastfm_status_disconnected");

    return (
        <div className="setting-view--lastfm-item">
            <CheckBoxSettingItem
                label={t("settings.network.lastfm_enable")}
                keyPath="lastfm.enabled"
            ></CheckBoxSettingItem>

            <div className="lastfm-fields">
                <InputSettingItem
                    width="100%"
                    label={t("settings.network.lastfm_api_key")}
                    keyPath="lastfm.apiKey"
                    trim
                    disabled={!enabled}
                ></InputSettingItem>
                <InputSettingItem
                    width="100%"
                    label={t("settings.network.lastfm_api_secret")}
                    keyPath="lastfm.apiSecret"
                    type="password"
                    trim
                    disabled={!enabled}
                ></InputSettingItem>
                <InputSettingItem
                    width="100%"
                    label={t("settings.network.lastfm_session_key")}
                    keyPath="lastfm.sessionKey"
                    type="password"
                    trim
                    disabled={!enabled}
                ></InputSettingItem>
            </div>

            <div className="lastfm-status-row">
                <span className="lastfm-status">{statusText}</span>
                <div className="lastfm-actions">
                    <button
                        disabled={phase.busy || !enabled}
                        onClick={() => {
                            void beginLastFmAuthorization();
                        }}
                    >
                        {t("settings.network.lastfm_connect")}
                    </button>
                    <button
                        disabled={
                            phase.busy ||
                            !enabled ||
                            phase.phase !== "awaiting-authorization"
                        }
                        onClick={() => {
                            void completeLastFmAuthorization();
                        }}
                    >
                        {t("settings.network.lastfm_finish")}
                    </button>
                    <button
                        disabled={phase.phase === "disconnected"}
                        onClick={() => {
                            disconnectLastFm();
                        }}
                    >
                        {t("settings.network.lastfm_disconnect")}
                    </button>
                </div>
            </div>

            <div className="lastfm-hint">
                {t("settings.network.lastfm_hint")}
            </div>
        </div>
    );
}
