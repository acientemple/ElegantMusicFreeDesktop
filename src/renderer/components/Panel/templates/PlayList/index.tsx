import "./index.scss";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import trackPlayer from "@renderer/core/track-player";
import Condition, { IfTruthy } from "@/renderer/components/Condition";
import Empty from "@/renderer/components/Empty";
import { getMediaPrimaryKey, isSameMedia } from "@/common/media-util";
import MusicFavorite from "@/renderer/components/MusicFavorite";
import Tag from "@/renderer/components/Tag";
import SvgAsset from "@/renderer/components/SvgAsset";
import useVirtualList from "@/hooks/useVirtualList";
import { useLongPress } from "@/hooks/useLongPress";
import { isWeb } from "@/renderer/utils/is-web";
import { rem, zIndexLevels } from "@/common/constant";
import { showMusicContextMenu } from "@/renderer/components/MusicList";
import MusicDownloaded from "@/renderer/components/MusicDownloaded";
import Base from "../Base";
import hotkeys from "hotkeys-js";
import { Trans, useTranslation } from "react-i18next";
import DragReceiver, { startDrag } from "@/renderer/components/DragReceiver";
import { useCurrentMusic, useMusicQueue } from "@renderer/core/track-player/hooks";
import {
    applyMusicMetaToList,
    useMusicMeta,
} from "@/renderer/core/music-meta";
import { usePluginDisplayName } from "@shared/plugin-manager/renderer";
import { useLocateMusicInSheet } from "@renderer/core/music-locate/use-locate-music-in-sheet";
import { hidePanel } from "@/renderer/components/Panel";
import { usePlayListJumpTarget } from "@renderer/core/play-list-jump";

const estimateItemHeight = 2.6 * rem;
const DRAG_TAG = "Playlist";

interface IProps {
    coverHeader?: boolean;
}

export default function PlayList(props: IProps) {
    const { coverHeader } = props;
    const musicQueue = useMusicQueue();
    const currentMusic = useCurrentMusic();
    const scrollElementRef = useRef<HTMLDivElement>();
    const [activeItems, setActiveItems] = useState<Set<number>>(new Set());
    const lastActiveIndexRef = useRef(0);

    const { t } = useTranslation();

    const musicMeta = useMusicMeta();
    /** 展示用队列：套用用户手动改过的信息，播放时仍用原始条目 */
    const displayQueue = useMemo(
        () => applyMusicMetaToList(musicQueue),
        [musicQueue, musicMeta],
    );

    const virtualController = useVirtualList({
        estimateItemHeight: estimateItemHeight,
        data: displayQueue,
        getScrollElement() {
            return scrollElementRef.current;
        },
        fallbackRenderCount: 0,
    });

    /**
     * 跳到队列的开头 / 结尾。
     *
     * 指令由外部发起（顶栏搜索框右边的空白处点击），这里订阅后执行。
     */
    const jumpTarget = usePlayListJumpTarget();
    /** 已经响应过的指令序号：队列长度变化时不要重复跳 */
    const handledJumpNonceRef = useRef(0);

    useEffect(() => {
        virtualController.setScrollElement(scrollElementRef.current);
        const currentMusic = trackPlayer.currentMusic;
        /**
         * 已经有人下过跳转指令时，别再抢位置。
         *
         * 面板往往就是为了响应那次跳转才打开的，
         * 这会儿又滚到「当前歌曲」会把用户要的起点顶掉。
         */
        if (currentMusic && !jumpTarget.nonce) {
            const queue = trackPlayer.musicQueue;
            const index = queue.findIndex((it) => isSameMedia(it, currentMusic));
            if (index > 4) {
                virtualController.scrollToIndex(index - 4);
            }
        }

        const ctrlAHandler = (evt: Event) => {
            evt.preventDefault();
            const queue = trackPlayer.musicQueue;
            setActiveItems(new Set(Array.from({ length: queue.length }, (_, i) => i)));
        };
        hotkeys("Ctrl+A", "play-list", ctrlAHandler);

        return () => {
            hotkeys.unbind("Ctrl+A", ctrlAHandler);
        };
        // 只在挂载时执行一次，jumpTarget.nonce 取的是首次渲染的值
    }, []);

    /**
     * 执行跳转指令。
     *
     * 放在上面那个 effect 之后：先挂上滚动容器，再滚。
     */
    useEffect(() => {
        if (
            !jumpTarget.nonce ||
            jumpTarget.nonce === handledJumpNonceRef.current
        ) {
            return;
        }
        handledJumpNonceRef.current = jumpTarget.nonce;
        const index =
            jumpTarget.position === "head"
                ? 0
                : Math.max(0, displayQueue.length - 1);
        virtualController.scrollToIndex(index, "auto");
        // virtualController 每次渲染都是新对象，不进依赖
    }, [jumpTarget.nonce, jumpTarget.position, displayQueue.length]);

    /**
     * 队列里的右键菜单：多选时对多首，否则对当前这一首。
     */
    const showQueueContextMenu = useCallback(
        (
            e: { clientX: number; clientY: number },
            rowIndex: number,
            rawItem: IMusic.IMusicItem,
        ) => {
            if (activeItems.size > 1) {
                const selectedItems: IMusic.IMusicItem[] = [];
                activeItems.forEach((index) => {
                    const item = musicQueue[index];
                    if (item) {
                        selectedItems.push(item);
                    }
                });
                showMusicContextMenu(
                    selectedItems,
                    e.clientX,
                    e.clientY,
                    "play-list",
                );
            } else {
                lastActiveIndexRef.current = rowIndex;
                setActiveItems(new Set([rowIndex]));
                showMusicContextMenu(rawItem, e.clientX, e.clientY, "play-list");
            }
        },
        [activeItems, musicQueue],
    );

    /** 触屏上没有右键，长按出菜单 */
    const longPress = useLongPress((e) => {
        const target = e.target as HTMLElement;
        const node = target.closest?.(
            "[data-queue-index]",
        ) as HTMLElement | null;
        if (!node) {
            return;
        }
        const rowIndex = Number(node.dataset.queueIndex);
        if (!Number.isFinite(rowIndex)) {
            return;
        }
        const rawItem = musicQueue[rowIndex];
        if (!rawItem) {
            return;
        }
        showQueueContextMenu(e, rowIndex, rawItem);
    });

    const onDrop = (fromIndex: number, toIndex: number) => {
        if (fromIndex === toIndex) {
            // 没有移动
            return;
        }
        const newData = musicQueue
            .slice(0, fromIndex)
            .concat(musicQueue.slice(fromIndex + 1));
        newData.splice(
            fromIndex > toIndex ? toIndex : toIndex - 1,
            0,
            musicQueue[fromIndex],
        );
        trackPlayer.setMusicQueue(newData);
    };

    useEffect(() => {
        setActiveItems(new Set());
    }, [musicQueue]);

    /**
     * 定位到歌单：
     * 在播放队列里点一首歌时，找到它所在的歌单跳过去，
     * 歌单列表会自动滚到那首歌并选中它。
     */
    const locate = useLocateMusicInSheet();
    const locateMusicInSheet = useCallback(
        (musicItem: IMusic.IMusicItem) => {
            if (locate(musicItem)) {
                hidePanel();
            }
        },
        [locate],
    );

    return (
        <Base
            width={"460px"}
            scrollable={false}
            coverHeader={coverHeader}
            /** 播放列表优先显示：置于所有操作界面（弹窗）之上 */
            zIndex={zIndexLevels.playListPanel}
        >
            <div className="playlist--header">
                <div className="playlist--title">
                    <Trans
                        i18nKey={"panel.play_list_song_num"}
                        values={{
                            number: musicQueue.length,
                        }}
                    ></Trans>
                </div>
                <div
                    role="button"
                    data-type='normalButton'
                    onClick={() => {
                        trackPlayer.reset();
                    }}
                >
                    {t("common.clear")}
                </div>
            </div>
            <div className="playlist--divider"></div>
            <div className="playlist--music-list-container" ref={scrollElementRef}>
                <Condition condition={musicQueue.length !== 0} falsy={<Empty></Empty>}>
                    <div
                        className="playlist--music-list-scroll"
                        style={{
                            height: virtualController.totalHeight,
                        }}
                        tabIndex={-1}
                        onFocus={() => {
                            hotkeys.setScope("play-list");
                        }}
                        onBlur={() => {
                            hotkeys.setScope("all");
                        }}
                    >
                        {virtualController.virtualItems.map((virtualItem) => {
                            const musicItem = virtualItem.dataItem;
                            const rowIndex = virtualItem.rowIndex;
                            /** 原始条目，播放等操作都用它 */
                            const rawItem = musicQueue[rowIndex] ?? musicItem;
                            return (
                                <div
                                    key={virtualItem.rowIndex}
                                    data-queue-index={rowIndex}
                                    style={{
                                        position: "absolute",
                                        left: 0,
                                        top: virtualItem.top,
                                    }}
                                    draggable
                                    onDragStart={(e) => {
                                        startDrag(e, rowIndex, DRAG_TAG);
                                    }}
                                    onDoubleClick={() => {
                                        trackPlayer.playMusic(rawItem);
                                    }}
                                    onContextMenu={(e) => {
                                        // 网页版要拦掉浏览器自带的右键菜单
                                        if (isWeb()) {
                                            e.preventDefault();
                                        }
                                        showQueueContextMenu(
                                            e,
                                            virtualItem.rowIndex,
                                            rawItem,
                                        );
                                    }}
                                    onPointerDown={longPress.onPointerDown}
                                    onPointerMove={longPress.onPointerMove}
                                    onPointerUp={longPress.onPointerUp}
                                    onPointerCancel={longPress.onPointerCancel}
                                    onClick={() => {
                                        // 如果点击的时候按下shift
                                        if (hotkeys.shift) {
                                            let start = lastActiveIndexRef.current;
                                            let end = virtualItem.rowIndex;

                                            if (start >= end) {
                                                [start, end] = [end, start];
                                            }

                                            if (end > musicQueue.length) {
                                                end = musicQueue.length - 1;
                                            }
                                            setActiveItems(
                                                new Set(
                                                    Array.from({ length: end - start + 1 }, (_, i) => start + i),
                                                ),
                                            );
                                        } else if (hotkeys.ctrl) {
                                            const newSet = new Set(activeItems);

                                            if (newSet.has(virtualItem.rowIndex)) {
                                                newSet.delete(virtualItem.rowIndex);
                                            } else {
                                                newSet.add(virtualItem.rowIndex);
                                            }
                                            setActiveItems(newSet);
                                        } else {
                                            setActiveItems(new Set([virtualItem.rowIndex]));
                                            lastActiveIndexRef.current = virtualItem.rowIndex;
                                            // 定位到这首歌所在的歌单
                                            locateMusicInSheet(rawItem);
                                        }
                                    }}
                                >
                                    <PlayListMusicItem
                                        key={getMediaPrimaryKey(musicItem)}
                                        isPlaying={isSameMedia(currentMusic, musicItem)}
                                        isActive={
                                            activeItems.has(virtualItem.rowIndex)
                                        }
                                        musicItem={musicItem}
                                    ></PlayListMusicItem>

                                    <IfTruthy condition={rowIndex === 0}>
                                        <DragReceiver
                                            position="top"
                                            rowIndex={0}
                                            tag={DRAG_TAG}
                                            insideTable
                                            onDrop={onDrop}
                                        ></DragReceiver>
                                    </IfTruthy>
                                    <DragReceiver
                                        position="bottom"
                                        rowIndex={rowIndex + 1}
                                        tag={DRAG_TAG}
                                        onDrop={onDrop}
                                    ></DragReceiver>
                                </div>
                            );
                        })}
                    </div>
                </Condition>
            </div>
        </Base>
    );
}

interface IPlayListMusicItemProps {
    isPlaying: boolean;
    musicItem: IMusic.IMusicItem;
    isActive?: boolean;
}

function _PlayListMusicItem(props: IPlayListMusicItemProps) {
    const { isPlaying, musicItem, isActive } = props;
    const platformDisplayName = usePluginDisplayName(musicItem?.platform);

    if (!musicItem) {
        return null;
    }

    return (
        <div
            className="play-list--music-item-container"
            style={{
                color: `var(--${isPlaying ? "primaryColor" : "textColor"})`,
            }}
            data-active={isActive}
        >
            <div className="playlist--options">
                <MusicFavorite musicItem={musicItem} size={16}></MusicFavorite>
                <MusicDownloaded musicItem={musicItem} size={16}></MusicDownloaded>
            </div>
            <div className="playlist--title" title={musicItem?.title}>
                {musicItem?.title ?? "-"}
            </div>
            <div className="playlist--artist" title={musicItem?.artist}>
                {musicItem?.artist ?? "-"}
            </div>
            <div className="playlist--platform">
                <Tag
                    style={{
                        width: "initial",
                    }}
                >
                    {platformDisplayName}
                </Tag>
            </div>
            <div
                className="playlist--remove"
                role="button"
                onClick={() => {
                    trackPlayer.removeMusic(musicItem);
                }}
            >
                <SvgAsset iconName="x-mark" size={16}></SvgAsset>
            </div>
        </div>
    );
}

const PlayListMusicItem = memo(
    _PlayListMusicItem,
    (prev, curr) =>
        prev.isPlaying === curr.isPlaying &&
        prev.musicItem === curr.musicItem &&
        prev.isActive === curr.isActive,
);
