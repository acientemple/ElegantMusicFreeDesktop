import { useCallback, useEffect, useRef } from "react";

/** 按住多久算「长按」（毫秒） */
const DEFAULT_DELAY = 500;

/**
 * 手指移动超过这个距离（px）就取消长按 —— 用户是在滚动，不是在长按。
 */
const DEFAULT_MOVE_TOLERANCE = 10;

export interface ILongPressOptions {
    /** 触发延时 */
    delay?: number;
    /** 取消长按的移动阈值 */
    moveTolerance?: number;
    /**
     * 只在触摸时触发（默认）。
     *
     * 鼠标的右键已经有 contextmenu 事件了，再叠一层长按会让人多点一次。
     */
    touchOnly?: boolean;
    /**
     * 关掉就完全不接管手势（默认开启）。
     *
     * 用在「只有网页版需要长按」的场景：桌面版有原生右键菜单，
     * 关掉之后连长按后浏览器补的那个 click 都不会被吃掉，
     * 行为跟从前一模一样。
     */
    enabled?: boolean;
}

export interface ILongPressHandlers {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: (e: React.PointerEvent) => void;
    onPointerCancel: (e: React.PointerEvent) => void;
    /**
     * 长按是否已经触发过。
     *
     * 长按之后浏览器还会补一个 click，
     * 用这个标记把那次 click 吃掉，免得「弹菜单」的同时又把歌选中了。
     */
    firedRef: React.MutableRefObject<boolean>;
}

/**
 * 长按手势。
 *
 * 桌面版有原生右键菜单，网页版（尤其是手机浏览器）没有 ——
 * iOS Safari 长按文本弹的是系统菜单，不是应用自己的菜单。
 * 这里用 Pointer 事件实现一套长按，
 * 让触屏设备也能拿到和桌面右键一样的菜单。
 */
export function useLongPress(
    onLongPress: (e: React.PointerEvent) => void,
    options?: ILongPressOptions,
): ILongPressHandlers {
    const {
        delay = DEFAULT_DELAY,
        moveTolerance = DEFAULT_MOVE_TOLERANCE,
        touchOnly = true,
        enabled = true,
    } = options ?? {};

    const timerRef = useRef<ReturnType<typeof setTimeout>>();
    const startRef = useRef<{ x: number; y: number } | null>(null);
    const firedRef = useRef(false);

    const callbackRef = useRef(onLongPress);
    callbackRef.current = onLongPress;

    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;

    const clear = useCallback(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = undefined;
        }
    }, []);

    useEffect(() => clear, [clear]);

    /**
     * 长按之后浏览器补的那个 click，必须吃掉。
     *
     * 长按弹菜单是在**手指还按着**的时候发生的；手指一抬，浏览器会补一个
     * click —— 这个 click 落在刚弹出来的菜单上（菜单正好盖在手指按的位置），
     * 一路冒泡到 window，把菜单又关掉了。表现就是「菜单闪一下就没了」。
     *
     * 两条细节都是实测出来的（Chrome + CDP 真实触摸事件）：
     *
     * 1. 那个 click 的 target 是**菜单**，不是被长按的元素 ——
     *    所以不能按「目标是不是长按的元素」来判断，要按「这是不是触摸派生的 click」。
     * 2. 触摸结束后浏览器还会补一个兼容的 `mousedown`，它排在 click 前面 ——
     *    所以重置标记只能挂在 `pointerdown` 上，用 `mousedown` 会把 click 漏出去。
     */
    useEffect(() => {
        const onPointerDownCapture = () => {
            // 新的按下落定：之前那个「待吞掉的 click」作废，
            // 不然用户接下来点菜单项会被误吞
            firedRef.current = false;
        };
        const onClickCapture = (e: MouseEvent) => {
            if (!firedRef.current) {
                return;
            }
            firedRef.current = false;
            // 鼠标的 click 不关我们的事（长按只对触摸生效）。
            // click 在浏览器里其实是 PointerEvent，DOM 类型里还写着 MouseEvent，
            // 所以这里自己取一下。
            const pointerType = (e as PointerEvent).pointerType;
            if (pointerType === "mouse") {
                return;
            }
            // 在捕获阶段就掐掉：事件根本到不了目标，
            // 既不会误触发选中，也不会冒泡到 window 把菜单关掉
            e.stopPropagation();
            e.preventDefault();
        };
        document.addEventListener("pointerdown", onPointerDownCapture, true);
        document.addEventListener("click", onClickCapture, true);
        return () => {
            document.removeEventListener("pointerdown", onPointerDownCapture, true);
            document.removeEventListener("click", onClickCapture, true);
        };
    }, []);

    const onPointerDown = useCallback(
        (e: React.PointerEvent) => {
            if (!enabledRef.current) {
                return;
            }
            if (touchOnly && e.pointerType !== "touch") {
                return;
            }
            firedRef.current = false;
            startRef.current = { x: e.clientX, y: e.clientY };
            clear();
            timerRef.current = setTimeout(() => {
                timerRef.current = undefined;
                firedRef.current = true;
                callbackRef.current(e);
            }, delay);
        },
        [clear, delay, touchOnly],
    );

    const onPointerMove = useCallback(
        (e: React.PointerEvent) => {
            const start = startRef.current;
            if (!start) {
                return;
            }
            const distance = Math.hypot(e.clientX - start.x, e.clientY - start.y);
            if (distance > moveTolerance) {
                // 在滚动，不算长按
                clear();
                startRef.current = null;
            }
        },
        [clear, moveTolerance],
    );

    const onPointerUp = useCallback(() => {
        clear();
        startRef.current = null;
    }, [clear]);

    return {
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel: onPointerUp,
        firedRef,
    };
}
