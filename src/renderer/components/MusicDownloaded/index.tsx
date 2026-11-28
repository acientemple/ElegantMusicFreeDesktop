import { isSameMedia } from "@/common/media-util";
import SvgAsset, { SvgAssetIconNames } from "@/renderer/components/SvgAsset";
import { memo, useEffect, useState } from "react";
import "./index.scss";
import { DownloadState, localPluginName } from "@/common/constant";
import Downloader from "@/renderer/core/downloader";
import { useTranslation } from "react-i18next";
import { isWeb } from "@/renderer/utils/is-web";

interface IMusicDownloadedProps {
    musicItem: IMusic.IMusicItem;
    size?: number;
}

function MusicDownloaded(props: IMusicDownloadedProps) {
    const { musicItem, size = 18 } = props;
    // const [loading, setLoading] = useState(false);

    const downloadState = Downloader.useDownloadState(musicItem);

    const { t } = useTranslation();
    const isDownloadedOrLocal =
    downloadState === DownloadState.DONE ||
    musicItem?.platform === localPluginName;

    // Web 版没有「下载到本地磁盘」，整列不显示
    if (isWeb()) {
        return null;
    }

    let iconName: SvgAssetIconNames = "array-download-tray";

    if (isDownloadedOrLocal) {
        iconName = "check-circle";
    } else if (
        downloadState !== DownloadState.NONE &&
    downloadState !== DownloadState.ERROR
    ) {
        iconName = "rolling-1s";
    }

    return (
        <div
            className={`music-download-base ${
                isDownloadedOrLocal ? "music-downloaded" : "music-can-download"
            }`}
            title={
                isDownloadedOrLocal ? t("common.downloaded") : t("common.download")
            }
            onClick={() => {
                if (
                    musicItem && (downloadState === DownloadState.NONE ||
                downloadState === DownloadState.ERROR)
                ) {
                    Downloader.startDownload(musicItem);
                }
            }}
        >
            <SvgAsset iconName={iconName} size={size}></SvgAsset>
        </div>
    );
}

export default memo(MusicDownloaded, (prev, curr) =>
    isSameMedia(prev.musicItem, curr.musicItem),
);
