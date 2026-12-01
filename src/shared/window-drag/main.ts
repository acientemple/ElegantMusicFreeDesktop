/**
 * https://github.com/electron/electron/issues/1354#issuecomment-1356330873
 */

import { BrowserWindow, ipcMain } from "electron";
import * as process from "node:process";
import debounce from "@/common/debounce";

const WM_MOUSEMOVE = 0x0200; // https://learn.microsoft.com/en-us/windows/win32/inputdev/wm-mousemove
const WM_LBUTTONUP = 0x0202; // https://learn.microsoft.com/en-us/windows/win32/inputdev/wm-lbuttonup

const MK_LBUTTON = 0x0001;

interface IDragOptions {
    width: number;
    height: number;
    getWindowSize?: () => ICommon.ISize;
    /**
     * 这个点是不是「不该拖窗口」。
     *
     * 可视化窗口既能整窗拖动、又能拖边缘缩放，两套手势都靠左键，
     * 所以拖拽要避开窗口边缘那几像素，把边缘让给缩放条。
     *
     * 返回 true 表示**本次按下不拖动窗口**，一直忽略到松手。
     */
    shouldIgnore?: (x: number, y: number) => boolean;
    onDragEnd: (position: ICommon.IPoint | null) => void;
}

const makeWin32WindowFullyDraggable = (
    browserWindow: BrowserWindow,
    options: IDragOptions,
): void => {
    const { height, width, getWindowSize, shouldIgnore, onDragEnd } = options;
    const initialPos = {
        x: 0,
        y: 0,
        height,
        width,
    };

    let dragging = false;
    /** 本次按下被判定为「不该拖」（在边缘上），忽略到松手 */
    let ignoring = false;
    let cachePosition: ICommon.IPoint | null = null;

    browserWindow.hookWindowMessage(WM_LBUTTONUP, () => {
        dragging = false;
        ignoring = false;
        if (cachePosition !== null) {
            onDragEnd(cachePosition);
        }
        cachePosition = null;
    });
    browserWindow.hookWindowMessage(
        WM_MOUSEMOVE,
        (wParam: Buffer, lParam: Buffer) => {
            if (!browserWindow) {
                return;
            }

            const wParamNumber: number = wParam.readInt16LE(0);

            if (!(wParamNumber & MK_LBUTTON)) {
                // <-- checking if left mouse button is pressed
                return;
            }

            // 正在缩放：缩放条和整窗拖拽都是左键，这一段时间不拖窗口
            if (resizingWindows.has(browserWindow.id)) {
                return;
            }

            const x = lParam.readInt16LE(0);
            const y = lParam.readInt16LE(2);
            if (ignoring) {
                // 本次按下落在边缘：交给缩放条，窗口不动
                return;
            }
            if (!dragging) {
                if (shouldIgnore?.(x, y)) {
                    ignoring = true;
                    return;
                }
                dragging = true;

                let initWidth = width;
                let initHeight = height;
                if (getWindowSize) {
                    const size = getWindowSize();
                    initWidth = size.width;
                    initHeight = size.height;
                }

                initialPos.x = x;
                initialPos.y = y;
                initialPos.height = initHeight;
                initialPos.width = initWidth;
                return;
            }

            cachePosition = {
                x: x + browserWindow.getPosition()[0] - initialPos.x,
                y: y + browserWindow.getPosition()[1] - initialPos.y,
            };
            browserWindow.setBounds({
                x: cachePosition.x,
                y: cachePosition.y,
                height: initialPos.height,
                width: initialPos.width,
            });
        },
    );
};

/**
 * 正在被缩放的窗口。
 *
 * 缩放条与整窗拖拽都是左键手势，必须互斥。
 * 这里由渲染进程明确告知（`@shared/window-resize/resizing`），
 * 不靠坐标猜边缘 —— Win32 hook 拿到的是客户区**物理像素**，
 * 窗口尺寸却是 DIP，高 DPI 屏上两者差一个缩放系数，猜不准。
 */
const resizingWindows = new Set<number>();


class WindowDrag {
    private registeredWindows = new Map<BrowserWindow, IDragOptions>();

    /**
     * 标记窗口正在缩放。
     *
     * 缩放条与整窗拖拽都是左键手势，按住缩放条时拖拽必须让路。
     */
    setWindowResizing(window: BrowserWindow, active: boolean) {
        if (!window || window.isDestroyed()) {
            return;
        }
        if (active) {
            resizingWindows.add(window.id);
        } else {
            resizingWindows.delete(window.id);
        }
    }

    setup(): void {
        ipcMain.on("set-window-draggable", (_evt, position) => {
            const window = BrowserWindow.fromWebContents(_evt.sender);
            if (this.registeredWindows.has(window)) {
                const metadata = this.registeredWindows.get(window);
                let width = metadata.width;
                let height = metadata.height;
                if (metadata.getWindowSize) {
                    const size = metadata.getWindowSize();
                    width = size.width;
                    height = size.height;
                }
                window.setBounds({
                    x: position.x,
                    y: position.y,
                    height: height,
                    width: width,
                });
                metadata.onDragEnd?.(position);
            }
        });

        /**
         * 按增量移动窗口。
         *
         * 主窗口是 frameless 的，标题栏靠 CSS 的 `-webkit-app-region: drag` 拖动，
         * 而拖动区收不到鼠标事件 —— 想在那儿放点击目标就得自己实现拖动。
         * Windows 上没有全局拖动的兜底（`injectHandler` 只在非 win32 生效），
         * 所以这里提供按增量移动窗口的能力。
         */
        ipcMain.on("move-window", (_evt, delta) => {
            const window = BrowserWindow.fromWebContents(_evt.sender);
            if (!window || window.isDestroyed()) {
                return;
            }
            if (!delta || !isFinite(delta.x) || !isFinite(delta.y)) {
                return;
            }
            const bounds = window.getBounds();
            window.setBounds({
                ...bounds,
                x: Math.round(bounds.x + delta.x),
                y: Math.round(bounds.y + delta.y),
            });
        });
    }

    setWindowDraggable(window: BrowserWindow, options: IDragOptions): void {
        if (process.platform === "win32") {
            makeWin32WindowFullyDraggable(window, options);
        } else {
            const originalDragEnd = options.onDragEnd;
            options.onDragEnd = debounce((position: ICommon.IPoint | null) => {
                originalDragEnd?.(position);
            }, 300, {
                leading: false,
                trailing: true,
            });
            this.registeredWindows.set(window, options);
            window.on("closed", () => {
                this.registeredWindows.delete(window);
            });
        }

    }
}

export default new WindowDrag();
