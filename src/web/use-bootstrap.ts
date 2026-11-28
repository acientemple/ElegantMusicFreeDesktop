/**
 * Web 版的渲染进程启动钩子。
 *
 * 桌面版 `src/renderer/document/useBootstrap.ts` 多做两件事：
 * 主题包初始化、检查更新。Web 版没有应用内更新，只保留主题包。
 */

import { useEffect, useLayoutEffect } from "react";
import { useNavigate } from "react-router-dom";

import ThemePack from "@shared/themepack/renderer";
import messageBus from "@shared/message-bus/renderer/main";

export function useWebBootstrap() {
    const navigate = useNavigate();

    useLayoutEffect(() => {
        ThemePack.setupThemePacks();
    }, []);

    useEffect(() => {
        messageBus.onCommand("Navigate", (route) => {
            navigate(route);
        });
    }, []);
}
