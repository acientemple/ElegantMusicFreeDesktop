/**
 * 托盘菜单「桌面歌词」一组菜单项的判定逻辑（零依赖）。
 *
 * 这里只回答两个问题：
 *   1. 当前状态下，菜单项该显示什么文案？
 *   2. 点击之后，要把状态设成什么值？
 *
 * 不碰 Electron、不碰 AppConfig，方便 node:test 直接加载。
 */

export type LyricMenuLabelKey =
    | "main.open_desktop_lyric"
    | "main.close_desktop_lyric"
    | "main.lock_desktop_lyric"
    | "main.unlock_desktop_lyric";

export type LyricMenuAction =
    | { type: "set-visibility"; visible: boolean }
    | { type: "set-lock"; locked: boolean };

export interface LyricMenuItem {
    /** 标签描述「点击后会发生什么」 */
    labelKey: LyricMenuLabelKey;
    /** 点击后要写入的目标状态 */
    action: LyricMenuAction;
}

export interface LyricMenuState {
    /** 桌面歌词当前是否开启 */
    visible: boolean;
    /** 桌面歌词当前是否锁定 */
    locked: boolean;
}

/**
 * 根据当前状态生成两个菜单项：开/关歌词、锁定/解锁。
 *
 * 注意标签语义是「动作」而不是「状态」：
 * 歌词已开启时显示「关闭桌面歌词」，点击后 visible 设为 false。
 */
export function decideLyricMenuItems(state: LyricMenuState): LyricMenuItem[] {
    return [
        state.visible
            ? {
                labelKey: "main.close_desktop_lyric",
                action: { type: "set-visibility", visible: false },
            }
            : {
                labelKey: "main.open_desktop_lyric",
                action: { type: "set-visibility", visible: true },
            },
        state.locked
            ? {
                labelKey: "main.unlock_desktop_lyric",
                action: { type: "set-lock", locked: false },
            }
            : {
                labelKey: "main.lock_desktop_lyric",
                action: { type: "set-lock", locked: true },
            },
    ];
}
