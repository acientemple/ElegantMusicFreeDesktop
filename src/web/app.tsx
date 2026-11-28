/**
 * Web 版的播放器外壳。
 *
 * 结构与桌面版的 `src/renderer/app.tsx` 一致：
 * 顶栏 + 页面区（侧栏 / 路由页面 / 侧滑面板）+ 歌词详情层 + 播放条。
 *
 * 差异只有一处：桌面版有「窗口缩放感应条」，浏览器里不需要。
 */

import { Outlet } from "react-router-dom";

import AppHeader from "@renderer/components/Header";
import MusicBar from "@renderer/components/MusicBar";
import MusicDetail from "@renderer/components/MusicDetail";
import PanelComponent from "@renderer/components/Panel";

import "@renderer/app.scss";

export default function App() {
    return (
        <div className="app-container">
            <AppHeader></AppHeader>
            <div className="body-container">
                <Outlet></Outlet>
                <PanelComponent></PanelComponent>
            </div>
            <MusicDetail></MusicDetail>
            <MusicBar></MusicBar>
        </div>
    );
}
