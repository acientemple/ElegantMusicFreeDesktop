import SvgAsset from "../SvgAsset";
import "./index.scss";
import { showModal } from "../Modal";
import { useNavigate, useLocation } from "react-router-dom";
import { useRef, useState } from "react";
import HeaderNavigator from "./widgets/Navigator";
import MusicDetail from "../MusicDetail";
import Condition from "../Condition";
import SearchHistory from "./widgets/SearchHistory";
import { addSearchHistory } from "@/renderer/utils/search-history";
import { isWeb } from "@/renderer/utils/is-web";
import { useTranslation } from "react-i18next";
import useAppConfig from "@/hooks/useAppConfig";
import AppConfig from "@shared/app-config/renderer";
import { appUtil, appWindowUtil } from "@shared/utils/renderer";
import { musicDetailShownStore } from "@renderer/components/MusicDetail/store";
import {
    getNextSheetJumpPosition,
    requestSheetJump,
} from "@renderer/core/sheet-jump";
import {
    isDoubleClick,
    isDragBeyondThreshold,
} from "@renderer/core/sheet-jump/pure";
import { moveWindow } from "@shared/window-drag/renderer";

/** 空白处：位移超过这个距离就算拖窗口，不算点击（px） */
const BLANK_DRAG_THRESHOLD = 4;
/** 两次点击间隔超过这个时长就不算双击（ms） */
const DOUBLE_CLICK_INTERVAL = 500;
/** 两次点击的位置差超过这个距离就不算双击（px） */
const DOUBLE_CLICK_DISTANCE = 8;

export default function AppHeader() {
    const navigate = useNavigate();
    const location = useLocation();
    const inputRef = useRef<HTMLInputElement>();
    const [showSearchHistory, setShowSearchHistory] = useState(false);
    const isHistoryFocusRef = useRef(false);

    const isMiniMode = useAppConfig("private.minimode");

    const { t } = useTranslation();

    /**
     * 顶栏空白处的拖动会话。
     *
     * 这块区域原本是窗口拖动区（`-webkit-app-region: drag`），
     * 而拖动区收不到鼠标事件 —— 想让它同时能当点击目标用，
     * 就得自己实现拖动：位移超过阈值算拖动，没超过才算点击。
     *
     * 用 screenX/screenY 而不是 clientX/clientY：
     * 窗口被自己移动之后 client 坐标会跟着变，
     * 拿它算增量会跟窗口位移「追着跑」，窗口会飘。
     */
    const blankDragRef = useRef<{
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        dragging: boolean;
    } | null>(null);

    /** 上一次点击的位置与时刻，用来判定双击 */
    const lastClickRef = useRef<{
        time: number;
        x: number;
        y: number;
    } | null>(null);

    if (!showSearchHistory) {
        isHistoryFocusRef.current = false;
    }

    function onSearchSubmit() {
        if (inputRef.current.value) {
            search(inputRef.current.value);
        }
    }

    function search(keyword: string) {
        navigate(`/main/search/${encodeURIComponent(keyword)}`);
        musicDetailShownStore.setValue(false);
        addSearchHistory(keyword);
        setShowSearchHistory(false);
    }

    /**
     * 跳到当前浏览的歌单的开头 / 结尾。
     *
     * 指令里带上当前路由，只有这个路由上的歌曲列表才会响应。
     */
    function jumpToSheetEdge() {
        requestSheetJump(location.pathname, getNextSheetJumpPosition());
    }

    function onBlankPointerDown(e: React.PointerEvent<HTMLDivElement>) {
        // 防止拖动时选中文本、防止拖到一半窗口失焦
        e.preventDefault();
        if (isWeb()) {
            // 网页版没有窗口可拖，只留点击
            return;
        }
        blankDragRef.current = {
            startX: e.screenX,
            startY: e.screenY,
            lastX: e.screenX,
            lastY: e.screenY,
            dragging: false,
        };
        try {
            // 捕获指针：鼠标拖到窗口外面时事件还是会继续送到这里
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // 忽略
        }
    }

    function onBlankPointerMove(e: React.PointerEvent<HTMLDivElement>) {
        const session = blankDragRef.current;
        if (!session) {
            return;
        }
        if (!session.dragging) {
            const dx = e.screenX - session.startX;
            const dy = e.screenY - session.startY;
            if (!isDragBeyondThreshold(dx, dy, BLANK_DRAG_THRESHOLD)) {
                return;
            }
            session.dragging = true;
        }
        const deltaX = e.screenX - session.lastX;
        const deltaY = e.screenY - session.lastY;
        session.lastX = e.screenX;
        session.lastY = e.screenY;
        if (deltaX !== 0 || deltaY !== 0) {
            moveWindow({ x: deltaX, y: deltaY });
        }
    }

    function onBlankPointerUp(e: React.PointerEvent<HTMLDivElement>) {
        const session = blankDragRef.current;
        blankDragRef.current = null;
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // 忽略
        }
        if (session?.dragging) {
            // 刚才是在拖窗口，不算点击
            return;
        }

        /**
         * 单击什么都不做，只有双击才跳转。
         *
         * 自己判定双击（时间间隔 + 位置）而不用浏览器的 dblclick：
         * 空白处还兼着拖窗口的职责，浏览器自带的判定在拖动之后容易误触发。
         */
        const current = { time: Date.now(), x: e.screenX, y: e.screenY };
        const prev = lastClickRef.current;
        if (
            prev &&
            isDoubleClick(
                prev,
                current,
                DOUBLE_CLICK_INTERVAL,
                DOUBLE_CLICK_DISTANCE,
            )
        ) {
            lastClickRef.current = null;
            jumpToSheetEdge();
            return;
        }
        lastClickRef.current = current;
    }

    /** 手势被中断（窗口失焦等）：只收尾，不触发跳转 */
    function onBlankPointerCancel(e: React.PointerEvent<HTMLDivElement>) {
        blankDragRef.current = null;
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // 忽略
        }
    }

    return (
        <div className="header-container">
            <div className="left-part">
                <div className="logo">
                    <SvgAsset iconName="logo"></SvgAsset>
                </div>
                <HeaderNavigator></HeaderNavigator>
                <div id="header-search" className="header-search">
                    <input
                        ref={inputRef}
                        className="header-search-input"
                        placeholder={t("app_header.search_placeholder")}
                        maxLength={50}
                        onClick={() => {
                            setShowSearchHistory(true);
                        }}
                        onKeyDown={(key) => {
                            if (key.key === "Enter") {
                                onSearchSubmit();
                            }
                        }}
                        onFocus={() => {
                            setShowSearchHistory(true);
                        }}
                        onBlur={() => {
                            setTimeout(() => {
                                if (!isHistoryFocusRef.current) {
                                    setShowSearchHistory(false);
                                }
                            }, 0);
                        }}
                    ></input>
                    <div className="search-submit" role="button" onClick={onSearchSubmit}>
                        <SvgAsset iconName="magnifying-glass"></SvgAsset>
                    </div>
                    <Condition condition={showSearchHistory}>
                        <SearchHistory
                            onHistoryClick={(item) => {
                                search(item);
                                inputRef.current.value = item;
                            }}
                            onHistoryPanelBlur={() => {
                                isHistoryFocusRef.current = false;
                                setShowSearchHistory(false);
                            }}
                            onHistoryPanelFocus={() => {
                                isHistoryFocusRef.current = true;
                                setShowSearchHistory(true);
                            }}
                        ></SearchHistory>
                    </Condition>
                </div>
            </div>

            {/**
             * 搜索框右边的空白处。
             *
             * 以前这块是窗口拖动区的一部分（拖动区收不到鼠标事件），
             * 现在改成点击目标：双击在当前歌单的开头与结尾之间切换。
             * 拖动窗口改由这里自己实现（见上面的拖动会话）。
             */}
            <div
                className="header-blank"
                title={t("app_header.sheet_jump")}
                onPointerDown={onBlankPointerDown}
                onPointerMove={onBlankPointerMove}
                onPointerUp={onBlankPointerUp}
                onPointerCancel={onBlankPointerCancel}
            ></div>

            <div className="right-part">
                <div
                    role="button"
                    className="header-button sparkles-icon"
                    onClick={() => {
                        showModal("Sparkles");
                    }}
                >
                    <SvgAsset iconName="sparkles"></SvgAsset>
                </div>
                <div
                    role="button"
                    className="header-button"
                    title={t("app_header.theme")}
                    onClick={() => {
                        navigate("/main/theme");
                        MusicDetail.hide();
                    }}
                >
                    <SvgAsset iconName="t-shirt-line"></SvgAsset>
                </div>
                <div
                    role="button"
                    className="header-button"
                    title={t("app_header.settings")}
                    onClick={() => {
                        navigate("/main/setting");
                        MusicDetail.hide();
                    }}
                >
                    <SvgAsset iconName="cog-8-tooth"></SvgAsset>
                </div>
                <div className="header-divider"></div>
                {/* 迷你模式 / 最小化 / 最大化 / 关闭 都是桌面窗口控制，Web 端没有 */}
                {isWeb() ? null : (
                    <>
                        <div
                            role="button"
                            title={t("app_header.minimode")}
                            className="header-button"
                            onClick={() => {
                                appWindowUtil.setMinimodeWindow(!isMiniMode);
                                if (!isMiniMode) {
                                    appWindowUtil.minMainWindow(true);
                                }
                            }}
                        >
                            <SvgAsset iconName="picture-in-picture-line"></SvgAsset>
                        </div>
                        <div
                            role="button"
                            title={t("app_header.minimize")}
                            className="header-button"
                            onClick={() => {
                                appWindowUtil.minMainWindow();
                            }}
                        >
                            <SvgAsset iconName="minus"></SvgAsset>
                        </div>
                        <div role="button" className="header-button" onClick={() => {
                            appWindowUtil.toggleMainWindowMaximize();
                        }}>
                            <SvgAsset iconName="square"></SvgAsset>
                        </div>
                        <div
                            role="button"
                            title={t("app_header.exit")}
                            className="header-button"
                            onClick={() => {
                                const exitBehavior = AppConfig.getConfig("normal.closeBehavior");
                                if (exitBehavior === "minimize") {
                                    appWindowUtil.minMainWindow(true);
                                } else {
                                    appUtil.exitApp();
                                }
                            }}
                        >
                            <SvgAsset iconName="x-mark"></SvgAsset>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
