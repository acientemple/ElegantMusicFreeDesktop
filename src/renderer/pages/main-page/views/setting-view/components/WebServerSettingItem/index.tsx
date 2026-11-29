/**
 * 「网页版服务端地址」的设置项。
 *
 * 填了地址之后：
 * - 桌面版启动时会把本地歌单推一份过去（迁移语义）
 * - 可以点按钮**立刻**推一次（overwrite 语义，以本地为准）
 *
 * 手机 / 平板上的网页版第一次打开时是空的，它会从这个服务端把歌单拉下来，
 * 所以「部署到公网 → 桌面版推一次 → 手机上就有歌单」这条链路就通了。
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import AppConfig from "@shared/app-config/renderer";
import useAppConfig from "@/hooks/useAppConfig";
import { pushLibraryToWebServer } from "@renderer/core/web-sync";

import "./index.scss";

export default function WebServerSettingItem() {
    const { t } = useTranslation();
    const savedUrl = useAppConfig("webServer.url");
    const [input, setInput] = useState<string>(savedUrl ?? "");
    const [pushing, setPushing] = useState(false);

    /** 失焦时把地址写进配置 */
    function saveUrl() {
        const next = input.trim();
        if (next === (savedUrl ?? "")) {
            return;
        }
        AppConfig.setConfig({ "webServer.url": next });
    }

    /** 立刻推一次歌单到服务端 */
    async function onPush() {
        const target = input.trim();
        if (!target) {
            toast.warning(t("settings.normal.web_server_no_url"));
            return;
        }
        setPushing(true);
        try {
            AppConfig.setConfig({ "webServer.url": target });
            const result = await pushLibraryToWebServer("overwrite", target);
            if (result.pushed) {
                toast.success(
                    t("settings.normal.web_server_push_success", {
                        sheets: result.sheetsAdded ?? 0,
                        music: result.musicAdded ?? 0,
                    }),
                );
            } else {
                toast.warning(
                    t("settings.normal.web_server_push_fail", {
                        reason: result.reason ?? "",
                    }),
                );
            }
        } catch (e) {
            toast.error(
                t("settings.normal.web_server_push_fail", {
                    reason: (e as Error)?.message ?? "",
                }),
            );
        } finally {
            setPushing(false);
        }
    }

    return (
        <div className="setting-view--web-server-item">
            <div className="input-label">
                {t("settings.normal.web_server_url")}
            </div>
            <div className="web-server-row">
                <input
                    spellCheck={false}
                    placeholder="https://musicfree.example.com"
                    value={input}
                    onChange={(e) => {
                        setInput(e.target.value);
                    }}
                    onBlur={saveUrl}
                ></input>
                <button
                    disabled={pushing}
                    onClick={() => {
                        void onPush();
                    }}
                >
                    {pushing
                        ? t("settings.normal.web_server_pushing")
                        : t("settings.normal.web_server_push")}
                </button>
            </div>
            <div className="web-server-hint">
                {t("settings.normal.web_server_hint")}
            </div>
        </div>
    );
}
