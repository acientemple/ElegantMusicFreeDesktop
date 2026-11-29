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
    } = options ?? {};

    const timerRef = useRef<ReturnType<typeof setTimeout>>();
    const startRef = useRef<{ x: number; y: number } | null>(null);
    const firedRef = useRef(false);

    const callbackRef = useRef(onLongPress);
    callbackRef.current = onLongPress;

    const clear = useCallback(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = undefined;
        }
    }, []);

    useEffect(() => clear, [clear]);

    const onPointerDown = useCallback(
        (e: React.PointerEvent) => {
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
