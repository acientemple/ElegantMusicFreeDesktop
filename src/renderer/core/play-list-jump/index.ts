/**
 * 播放列表的「跳到开头 / 结尾」。
 *
 * 顶栏搜索框右边的空白处点一下，就在这里下个指令：
 * 让播放队列面板滚到队列的开头或结尾，两头交替。
 *
 * 位置本身在 pure.ts 里（纯函数，能被 node:test 直接加载），
 * 这里管两件事：
 * - 「下一次该跳哪一头」这个跨组件的状态；
 * - 把指令发给播放队列面板（面板订阅后执行滚动）。
 */

import Store from "@/common/store";
import {
    INITIAL_JUMP_POSITION,
    nextJumpPosition,
    PlayListJumpPosition,
} from "./pure";

export type { PlayListJumpPosition };

interface IPlayListJumpTarget {
    position: PlayListJumpPosition;
    /** 每次请求都会变，用来触发订阅方 */
    nonce: number;
}

const jumpStore = new Store<IPlayListJumpTarget>({
    /**
     * 初始是结尾，这样第一次点击跳到开头。
     */
    position: INITIAL_JUMP_POSITION,
    nonce: 0,
});

/**
 * 让播放队列滚到开头或结尾。
 *
 * @param position 开头还是结尾
 */
export function requestPlayListJump(position: PlayListJumpPosition) {
    const current = jumpStore.getValue();
    jumpStore.setValue({
        position,
        nonce: current.nonce + 1,
    });
}

/**
 * 下一次点击该跳到哪一头。
 *
 * 开头与结尾交替：第一次跳到开头，之后在两头之间来回切。
 */
export function getNextPlayListJumpPosition(): PlayListJumpPosition {
    return nextJumpPosition(jumpStore.getValue().position);
}

/** 订阅跳转指令 */
export function usePlayListJumpTarget() {
    return jumpStore.useValue();
}
