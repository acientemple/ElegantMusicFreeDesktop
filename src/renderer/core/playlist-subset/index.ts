/**
 * 歌单随机 / 智能子集播放 —— 运行时服务层（薄）。
 *
 * 职责：把配置、effective 元数据、收藏判定喂给纯模块，
 * 再把生成的子集交给播放器；判定逻辑全部在 ./pure.ts。
 *
 * 严守两条边界（见设计文档）：
 * 1. 只调 trackPlayer.playMusicWithReplaceQueue 这一纯调度 API，
 *    不改播放器核心、不碰音频链路；
 * 2. 子集里的对象保持原引用（不 clone），来源标记与 indexMap 才能正确定位。
 */

import AppConfig from "@shared/app-config/renderer";
import MusicSheet from "@/renderer/core/music-sheet";
import trackPlayer from "@renderer/core/track-player";
import { applyMusicMeta } from "@/renderer/core/music-meta";
import {
    getTrackableSheetId,
    markMusicOriginSheet,
} from "@renderer/core/music-locate";
import {
    buildSubset,
    clampSubsetSize,
    type SubsetStrategy,
} from "./pure";

/**
 * 按策略从 musicList 抽子集并替换播放队列。
 *
 * @returns 实际进入队列的歌曲数；0 表示无可用子集（调用方应提示，
 *          且不会清空用户当前的播放队列）
 */
export function playSubset(
    musicList: IMusic.IMusicItem[],
    musicSheet: IMusic.IMusicSheetItem,
    strategy: SubsetStrategy,
): number {
    const size = clampSubsetSize(
        AppConfig.getConfig("playMusic.randomSubsetSize"),
    );

    const subset = buildSubset(musicList, {
        strategy,
        size,
        // byArtist 用用户改过的歌手名分组，但通过提取函数取值，
        // 不 clone 对象 —— 结果数组仍是原 musicList 里的引用。
        artistOf: (item) => applyMusicMeta(item).artist ?? "",
        // favorite 由渲染进程可达的收藏判定提供；纯模块不感知 MusicSheet。
        isFavorite: (item) => MusicSheet.frontend.isFavoriteMusic(item),
        random: Math.random,
    });

    if (!subset.length) {
        return 0;
    }

    // 子集中的歌仍能「定位回原歌单」；非本地歌单 id 为空串，安全 no-op。
    markMusicOriginSheet(getTrackableSheetId(musicSheet), subset);
    trackPlayer.playMusicWithReplaceQueue(subset);
    return subset.length;
}
