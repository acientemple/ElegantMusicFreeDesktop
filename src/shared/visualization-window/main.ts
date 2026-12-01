/**
 * 可视化窗口的主进程侧：全屏开关与原生右键菜单。
 *
 * 菜单用 Electron 原生 `Menu`（托盘菜单已有先例）：
 * 渲染进程自绘菜单要带一整套样式，在独立窗口里不划算，
 * 原生菜单反而更符合 Windows 的手感。
 */

import { BrowserWindow, ipcMain, Menu, screen } from "electron";
import AppConfig from "@shared/app-config/main";
import type {
    IContextMenuPayload,
    IDisplayRect,
    ISetFullScreenPayload,
} from "./type";

/**
 * 按载荷拼出右键菜单。
 *
 * 文案全部来自渲染进程（它有 i18n），主进程只管摆位置。
 */
export function buildContextMenu(
    payload: IContextMenuPayload,
    win: BrowserWindow,
): Menu {
    const { labels, effects, sizes, current } = payload;

    const template: Electron.MenuItemConstructorOptions[] = [
        {
            label: labels.effect,
            submenu: effects.map((effect) => ({
                label: effect.label,
                type: "radio",
                checked: effect.id === current,
                click: () => {
                    AppConfig.setConfig({
                        "visualization.effect": effect.id,
                    });
                },
            })),
        },
        {
            label: labels.size,
            submenu: sizes.map((size) => ({
                label: size.label,
                click: () => {
                    win.setBounds({
                        ...win.getBounds(),
                        width: size.width,
                        height: size.height,
                    });
                },
            })),
        },
        {
            label: payload.fullScreen
                ? labels.exitFullScreen
                : labels.fullScreen,
            click: () => {
                setFullScreen(win, !payload.fullScreen, payload.display);
            },
        },
        { type: "separator" },
        {
            label: labels.close,
            click: () => {
                win.close();
            },
        },
    ];

    return Menu.buildFromTemplate(template);
}

/**
 * 全屏状态。
 *
 * **不能只信 `win.isFullScreen()`**：Windows 上无边框窗口（`frame: false`）
 * 的原生全屏状态回报不可靠（进没进全屏都可能报 false，
 * 有时窗口明明是普通大小，它又报 true）。
 * 所以这里自己记一份，渲染进程问的就是这份。
 */
const fullScreenStates = new Map<number, boolean>();

/**
 * 我们自己清了原生全屏状态，接下来那个原生事件不算数。
 *
 * 清原生全屏会让 Electron 补一个 `leave-full-screen` 事件，
 * 那个事件是我们「主动清」的，不能拿它覆盖我们自己的状态
 * （事件是异步到的，晚一步就把状态改回去了）。
 */
const suppressedNativeEvents = new Set<number>();

/**
 * 窗口在「非全屏」时的边界，退出全屏时还原。
 *
 * 不能只在进全屏那一刻存一次：那一次拿到的边界可能已经是上一次的残留，
 * 退出时就会还原到错误的位置。这里跟着窗口的 resize / move 事件持续更新，
 * 记录的一定是「用户最后看到的那个尺寸」。
 */
const normalBounds = new Map<number, Electron.Rectangle>();

/** 通知渲染进程全屏状态变了 */
function notifyFullScreen(win: BrowserWindow, fullScreen: boolean) {
    if (win.isDestroyed()) {
        return;
    }
    win.webContents.send(
        "@shared/visualization-window/full-screen-changed",
        fullScreen,
    );
}

/**
 * 开始跟踪一个窗口的「非全屏边界」。
 *
 * 窗口每次移动 / 缩放都会更新记录，退出全屏时按它还原。
 */
export function trackNormalBounds(win: BrowserWindow) {
    const remember = () => {
        if (win.isDestroyed() || fullScreenStates.get(win.id)) {
            return;
        }
        normalBounds.set(win.id, win.getBounds());
    };
    win.on("resize", remember);
    win.on("move", remember);
}

/**
 * 切全屏。
 *
 * 全屏 = 把窗口铺满它所在的那块显示器。
 *
 * **矩形由渲染进程上报**（`window.screen` 那套坐标和 `win.getBounds()` 同属 DIP），
 * 主进程自己用 `screen.getDisplayMatching()` 算出来的矩形在
 * 多显示器 + 不同缩放系数的机器上会落到别的显示器上，
 * 结果就是「全屏了但只铺满屏幕的一小块」。
 *
 * Windows 上不用 Electron 的原生全屏：无边框窗口的 `isFullScreen()` 回报不可靠
 * （永远是 false），而且透明窗口的原生全屏行为也不稳定。
 * 自己算边界反而可控 —— 位置尺寸与显示器对齐，退出时按记录还原。
 */
export function setFullScreen(
    win: BrowserWindow,
    enabled: boolean,
    display?: IDisplayRect,
) {
    if (win.isDestroyed()) {
        return;
    }
    const wasFullScreen = fullScreenStates.get(win.id) === true;

    if (process.platform === "win32") {
        // 先把原生全屏状态清掉。
        //
        // 原生全屏和手动边界是两套机制，一起用会打架：
        // 退出原生全屏时 Electron 会把窗口还原成「它自己记着的那个旧矩形」，
        // 那个矩形可能还是缩放过 DPI 的旧尺寸，还原出来大小就错了。
        // 自己管边界之前先让原生状态归零，后面就只剩我们说了算。
        if (win.isFullScreen()) {
            suppressedNativeEvents.add(win.id);
            win.setFullScreen(false);
        }

        fullScreenStates.set(win.id, enabled);

        if (enabled) {
            if (!wasFullScreen) {
                normalBounds.set(win.id, win.getBounds());
            }
            win.setBounds(display ?? fallbackDisplayRect(win));
        } else {
            const saved = normalBounds.get(win.id);
            if (saved) {
                win.setBounds(saved);
            }
        }
    } else {
        // 其它平台用 Electron 原生全屏：系统自己知道该铺哪块屏，
        // 状态由 enter/leave-full-screen 事件带回来
        fullScreenStates.set(win.id, enabled);
        win.setFullScreen(enabled);
    }

    notifyFullScreen(win, enabled);
}

/**
 * 渲染进程没上报显示器矩形时的兜底。
 *
 * 只在拿不到上报值时用（正常路径都有上报）。
 */
function fallbackDisplayRect(win: BrowserWindow): IDisplayRect {
    const bounds = screen.getDisplayMatching(win.getBounds()).bounds;
    return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
    };
}

/**
 * 这个窗口当前是不是全屏（按我们自己记的状态）。
 *
 * Windows 上 `win.isFullScreen()` 不可靠，调用方一律问这里。
 */
export function isWindowFullScreen(win: BrowserWindow): boolean {
    return fullScreenStates.get(win.id) === true;
}

/**
 * 外部（全屏事件）同步全屏状态。
 *
 * 原生全屏是**外部**也能触发的（用户按 F11、系统自己切），
 * 这时候要把状态同步过来，界面才知道该不该铺不透明底色。
 *
 * 但我们主动清原生全屏时补的那个事件不算数（见 `suppressedNativeEvents`）。
 */
export function syncFullScreenFromEvent(
    win: BrowserWindow,
    fullScreen: boolean,
) {
    // 只吞「退出」事件：那是我们主动清原生全屏时 Electron 补的。
    // 「进入」事件一定要认 —— 外部触发（用户按 F11、系统自己切）全靠它同步。
    if (!fullScreen && suppressedNativeEvents.delete(win.id)) {
        return;
    }
    fullScreenStates.set(win.id, fullScreen);
    notifyFullScreen(win, fullScreen);
}

class VisualizationWindow {
    setup() {
        ipcMain.on(
            "@shared/visualization-window/set-full-screen",
            (evt, payload: ISetFullScreenPayload) => {
                const win = BrowserWindow.fromWebContents(evt.sender);
                if (!win || win.isDestroyed() || !payload) {
                    return;
                }
                setFullScreen(win, !!payload.enabled, payload.display);
            },
        );

        ipcMain.handle(
            "@shared/visualization-window/is-full-screen",
            (evt) => {
                const win = BrowserWindow.fromWebContents(evt.sender);
                if (!win || win.isDestroyed()) {
                    return false;
                }
                // **不查原生状态**：Windows 上无边框窗口的 `win.isFullScreen()`
                // 不可靠（窗口明明是普通大小也会报 true），
                // 拿它当答案会让窗口莫名其妙变成「全屏」的样子。
                // 我们自己记的那份才是准的，没记过就是没全屏。
                return fullScreenStates.get(win.id) === true;
            },
        );

        ipcMain.on(
            "@shared/visualization-window/show-context-menu",
            (evt, payload: IContextMenuPayload) => {
                const win = BrowserWindow.fromWebContents(evt.sender);
                if (!win || win.isDestroyed() || !payload) {
                    return;
                }
                // 不传坐标：原生菜单默认弹在鼠标所在处，正好是右键的位置
                buildContextMenu(payload, win).popup({ window: win });
            },
        );
    }
}

export default new VisualizationWindow();
