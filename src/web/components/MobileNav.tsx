/**
 * 网页版的移动端导航：底部 Tab 栏 + 抽屉侧栏。
 *
 * 桌面版的布局是「左侧固定侧栏 + 宽播放条」，在手机上放不下：
 * 220px 的侧栏加上 290px 的歌曲信息，390px 宽的屏幕根本没法看。
 *
 * 所以窄屏时改成：
 *
 * - 侧栏收进**抽屉**（从左边滑出），内容还是复用桌面版的 `SideBar`
 * - 底部加一条 **Tab 栏**，放最常用的几个入口
 * - 顶栏左侧换成**菜单按钮**（桌面版的 logo 在窄屏里太占地方）
 *
 * 宽屏（桌面浏览器）保持桌面版布局，不渲染这些东西。
 *
 * 两个实现上的坑：
 *
 * 1. **必须用 portal 挂到 body 上**。主题包会给 `.body-container` 设
 *    `z-index: 1`，那会形成独立的层叠上下文——抽屉挂在里面就永远
 *    压不过播放条（4000）。挂到 body 上才是根层级的比较。
 * 2. **侧栏会被挂载两次**（页面里那个用 CSS 藏起来，抽屉里这个是可见的）。
 *    `SideBar` 及其子组件都是 store 订阅型的，多挂一份没有副作用。
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import SvgAsset from "@/renderer/components/SvgAsset";
import SideBar from "@renderer/pages/main-page/components/SideBar";
import MusicDetail from "@renderer/components/MusicDetail";

import { isMobileViewport, subscribeMobileViewport } from "../mobile";

import "./MobileNav.scss";

/** 顶栏搜索框的选择器（点了 Tab 栏的「搜索」就聚焦它） */
const SEARCH_INPUT_SELECTOR = "#header-search .header-search-input";

export default function MobileNav() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();

    const [mobile, setMobile] = useState(isMobileViewport());
    const [drawerOpen, setDrawerOpen] = useState(false);

    useEffect(() => subscribeMobileViewport(setMobile), []);

    // 抽屉打开时锁住背景滚动
    useEffect(() => {
        if (!drawerOpen) {
            return;
        }
        const previous = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = previous;
        };
    }, [drawerOpen]);

    // 路由变了就把抽屉收起来（点完歌单直接看内容）
    useEffect(() => {
        setDrawerOpen(false);
    }, [location.pathname]);

    if (!mobile) {
        return null;
    }

    /** 跳到某个页面并顺手关掉抽屉、收起歌曲详情 */
    const goTo = (route: string) => {
        navigate(`/main/${route}`);
        MusicDetail.hide();
    };

    const tabs = [
        {
            key: "search",
            iconName: "magnifying-glass" as const,
            label: t("web.mobile_tab.search"),
            onClick: () => {
                document
                    .querySelector<HTMLInputElement>(SEARCH_INPUT_SELECTOR)
                    ?.focus();
            },
        },
        {
            key: "sheets",
            iconName: "list-bullet" as const,
            label: t("web.mobile_tab.sheets"),
            onClick: () => {
                setDrawerOpen(true);
            },
        },
        {
            key: "toplist",
            iconName: "trophy" as const,
            label: t("side_bar.toplist"),
            route: "toplist",
        },
        {
            key: "recommend",
            iconName: "fire" as const,
            label: t("side_bar.recommend_sheets"),
            route: "recommend-sheets",
        },
        {
            key: "setting",
            iconName: "cog-8-tooth" as const,
            label: t("app_header.settings"),
            route: "setting",
        },
    ];

    return createPortal(
        <>
            {/**
             * 顶栏左侧的菜单按钮。
             * 桌面版的 logo 在窄屏里太占地方，CSS 会把它藏掉，
             * 这个按钮顶上它的位置。
             */}
            <div
                className="mobile-menu-button"
                role="button"
                title={t("web.mobile_menu")}
                onClick={() => {
                    setDrawerOpen(true);
                }}
            >
                <SvgAsset iconName="list-bullet"></SvgAsset>
            </div>

            {/**
             * 抽屉的遮罩。层级要低于抽屉本身、高于页面与播放条。
             * 与 src/common/constant.ts 的 zIndexLevels.mobileDrawer 保持一致。
             */}
            <div
                className="mobile-drawer-backdrop"
                data-open={drawerOpen}
                onClick={() => {
                    setDrawerOpen(false);
                }}
            ></div>

            <div className="mobile-drawer" data-open={drawerOpen}>
                <div className="mobile-drawer-header">
                    <span className="mobile-drawer-title">
                        {t("web.mobile_drawer_title")}
                    </span>
                    <div
                        className="mobile-drawer-close"
                        role="button"
                        title={t("common.close")}
                        onClick={() => {
                            setDrawerOpen(false);
                        }}
                    >
                        <SvgAsset iconName="x-mark"></SvgAsset>
                    </div>
                </div>
                <SideBar></SideBar>
            </div>

            <nav className="mobile-tab-bar">
                {tabs.map((tab) => {
                    const selected = tab.route
                        ? location.pathname === `/main/${tab.route}`
                        : false;
                    return (
                        <div
                            key={tab.key}
                            className="mobile-tab-item"
                            data-selected={selected}
                            role="button"
                            onClick={() => {
                                if (tab.onClick) {
                                    tab.onClick();
                                    return;
                                }
                                if (tab.route) {
                                    goTo(tab.route);
                                }
                            }}
                        >
                            <SvgAsset iconName={tab.iconName}></SvgAsset>
                            <span className="mobile-tab-label">
                                {tab.label}
                            </span>
                        </div>
                    );
                })}
            </nav>
        </>,
        document.body,
    );
}
