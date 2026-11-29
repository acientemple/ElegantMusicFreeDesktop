import "./index.scss";
import { musicDetailShownStore } from "@renderer/components/MusicDetail/store";
import SvgAsset from "@renderer/components/SvgAsset";
import { useTranslation } from "react-i18next";
import { appUtil, appWindowUtil } from "@shared/utils/renderer";
import AppConfig from "@shared/app-config/renderer";
import useAppConfig from "@/hooks/useAppConfig";
import { isWeb } from "@/renderer/utils/is-web";


export default function Header() {
    const { t } = useTranslation();

    /** 迷你模式是否开着。开着时按钮点亮，跟顶栏那个按钮状态一致 */
    const isMiniMode = useAppConfig("private.minimode");


    return <div className='music-detail--header-container' >
        <div
            className="hide-music-detail"
            role="button"
            title={t("music_bar.close_music_detail_page")}
            onClick={() => {
                musicDetailShownStore.setValue(false);
            }}
        >
            <SvgAsset iconName="chevron-down"></SvgAsset>
        </div>
        {/**
         * 窗口控制按钮（迷你模式 / 最小化 / 最大化 / 退出）只在桌面版有意义。
         * 网页版里它们全是空操作，留着只会让人以为「关闭按钮在那几个旁边」，
         * 反而更难找 —— 直接不渲染。
         */}
        {isWeb() ? null : (
            <div className='music-detail--header-right'>
                <div
                    role="button"
                    title={t("app_header.minimode")}
                    className="header-button"
                    data-active={isMiniMode}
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
            </div>
        )}
    </div>;

}
