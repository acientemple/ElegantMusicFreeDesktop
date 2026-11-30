import { getGlobalContext } from "@shared/global-context/renderer";


interface IMod {
    dragWindow(position: ICommon.IPoint): void;
    moveWindow(delta: ICommon.IPoint): void;
}

const mod = window["@shared/window-drag" as any] as unknown as IMod;

/**
 * 现取桥接模块。
 *
 * 不用模块级常量兜底：网页版的 bridge 是页面脚本挂上去的，
 * 渲染模块加载得早的话，常量可能取到 undefined。
 */
function getMod(): IMod | undefined {
    return (
        (window["@shared/window-drag" as any] as unknown as IMod | undefined) ??
        mod
    );
}

let startClientPos: ICommon.IPoint | null = null;
let isMoving = false;
let injected = false;

/**
 * 按增量移动窗口。
 *
 * 主窗口是 frameless 的，标题栏靠 CSS 的 `-webkit-app-region: drag` 拖动，
 * 而拖动区收不到鼠标事件 —— 想在那儿放点击目标，就得自己实现拖动。
 * Windows 上没有全局拖动兜底（`injectHandler` 只在非 win32 生效），
 * 所以这里提供按增量移动窗口的能力。
 *
 * 网页版没有窗口可拖，直接什么都不做。
 */
export function moveWindow(delta: ICommon.IPoint) {
    try {
        getMod()?.moveWindow?.(delta);
    } catch (e) {
        // 网页版没有这个能力
    }
}


function injectHandler() {
    const task = () => setTimeout(() => {
        if (injected) {
            return;
        }
        injected = true;

        if (getGlobalContext().platform !== "win32") {
            // win32使用make-window-fully-draggable方案
            window.addEventListener("mousedown", (e) => {
                startClientPos = {
                    x: e.clientX,
                    y: e.clientY,
                };
                isMoving = true;
            });
            window.addEventListener("mousemove", (e) => {
                if (startClientPos && isMoving) {
                    mod.dragWindow({
                        x: e.screenX - startClientPos.x,
                        y: e.screenY - startClientPos.y,
                    });
                }
            });

            window.addEventListener("mouseup", () => {
                isMoving = false;
                startClientPos = null;
            });
        }
    });

    if (document.readyState === "complete") {
        task();
    } else {
        document.onload = task;
    }
}

const WindowDrag = {
    injectHandler,
};

export default WindowDrag;
