/**
 * 双击顶栏空白处，跳到当前浏览的歌单的开头 / 结尾。
 *
 * 指令从这里下发给当前页面上的歌曲列表，
 * 列表订阅后滚动到对应位置（见 components/MusicList）。
 *
 * 位置本身在 pure.ts 里（纯函数，能被 node:test 直接加载），
 * 这里管「下一次该跳哪一头」这个跨组件的状态，
 * 以及把指令发给列表。
 */

import Store from "@/common/store";
import { RequestStateCode } from "@/common/constant";
import {
    INITIAL_SHEET_JUMP_POSITION,
    nextJumpPosition,
    SheetJumpPosition,
    SheetLoadState,
} from "./pure";

export type { SheetJumpPosition, SheetLoadState } from "./pure";
export { decideSheetJump } from "./pure";

interface ISheetJumpTarget {
    position: SheetJumpPosition;
    /**
     * 下指令时的路由。
     *
     * 只有当前路由上的列表才响应 —— 否则同一个页面上
     * 挂着多个列表时会一起乱跳。
     */
    route: string;
    /** 每次请求都会变，用来触发订阅方 */
    nonce: number;
}

const jumpStore = new Store<ISheetJumpTarget>({
    position: INITIAL_SHEET_JUMP_POSITION,
    route: "",
    nonce: 0,
});

/**
 * 让当前页面上的歌曲列表跳到开头或结尾。
 *
 * @param route 下指令时的路由
 * @param position 开头还是结尾
 */
export function requestSheetJump(route: string, position: SheetJumpPosition) {
    const current = jumpStore.getValue();
    jumpStore.setValue({
        position,
        route,
        nonce: current.nonce + 1,
    });
}

/**
 * 下一次双击该跳到哪一头。
 *
 * 开头与结尾交替：第一次跳到开头，之后在两头之间来回切。
 */
export function getNextSheetJumpPosition(): SheetJumpPosition {
    return nextJumpPosition(jumpStore.getValue().position);
}

/** 订阅跳转指令 */
export function useSheetJumpTarget() {
    return jumpStore.useValue();
}

/**
 * 把请求状态翻译成「列表加载到哪儿了」。
 *
 * 翻译放在这一层而不是 pure.ts：pure.ts 不依赖任何别名，
 * 而 RequestStateCode 在 @/common/constant 里。
 */
export function toSheetLoadState(
    state?: RequestStateCode,
): SheetLoadState {
    if (state === RequestStateCode.PARTLY_DONE) {
        // 还有下一页
        return "partial";
    }
    if (
        state === RequestStateCode.PENDING_FIRST_PAGE ||
        state === RequestStateCode.PENDING_REST_PAGE
    ) {
        return "loading";
    }
    return "complete";
}
