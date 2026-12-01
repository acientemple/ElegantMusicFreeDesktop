import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import throttle from "lodash.throttle";

interface IVirtualListProps<T> {
    /** 滚动的容器 */
    getScrollElement?: () => HTMLElement;
    /** 滚动容器的query */
    scrollElementQuery?: string;
    /** 元素高度和列表高度 */
    estimateItemHeight: number;

    /** 数据 */
    data: T[];
    /** 渲染数目 */
    renderCount?: number;
    /** 虚拟列表失效时的渲染数目 */
    fallbackRenderCount?: number;
    /** 偏移高度 */
    offsetHeight?: number | (() => number);
}

interface IVirtualItem<T> {
    /** 偏移 */
    top: number;
    /** 下标 */
    rowIndex: number;
    /** 数据 */
    dataItem: T;
}

export default function useVirtualList<T>(props: IVirtualListProps<T>) {
    const {
        estimateItemHeight,
        data,
        renderCount = 40,
        fallbackRenderCount = -1,
        getScrollElement,
        scrollElementQuery,
        offsetHeight = 0,
    } = props;
    const dataRef = useRef(data);
    dataRef.current = data;

    /**
     * 调用方每次渲染都会新建 `getScrollElement`，
     * 所以这里用 ref 存最新的那份，免得 effect 反复重挂。
     */
    const resolveRef = useRef<() => HTMLElement | null>();
    resolveRef.current = getScrollElement
        ? () => getScrollElement()
        : () => document.querySelector(scrollElementQuery);

    const offsetRef = useRef(offsetHeight);
    offsetRef.current = offsetHeight;

    const renderCountRef = useRef(renderCount);
    renderCountRef.current = renderCount;

    const fallbackRef = useRef(fallbackRenderCount);
    fallbackRef.current = fallbackRenderCount;

    const [virtualItems, setVirtualItems] = useState<IVirtualItem<T>[]>([]);
    /**
     * 列表的总高度。
     *
     * 直接从数据算，**不要**用 state + effect 存 ——
     * 那样会比数据晚一轮提交：
     * 数据涨到 177 首的那一帧，高度还是旧的 150 首，
     * 这时去滚到底会被按旧高度截断，停在半路。
     */
    const totalHeight = useMemo(
        () => data.length * estimateItemHeight,
        [data.length, estimateItemHeight],
    );

    const scrollElementRef = useRef<HTMLElement>();

    /** 列表顶部到滚动容器顶部的距离 */
    function readOffset() {
        const offset = offsetRef.current;
        return typeof offset === "number" ? offset : offset();
    }

    /**
     * 当前滚动位置。
     *
     * 优先用滚动容器自己的位置；容器不可滚（或者压根没找到容器）时，
     * 退回到页面本身的滚动位置 —— 有些环境下滚的是页面而不是容器，
     * 只盯着容器会让列表一直停在第一屏。
     */
    function readScrollTop() {
        const element = scrollElementRef.current;
        if (element && element.scrollHeight > element.clientHeight) {
            return Math.max(0, (element.scrollTop ?? 0) - readOffset());
        }
        return Math.max(0, window.scrollY ?? 0);
    }

    const scrollHandler = useCallback(
        throttle(
            () => {
                const scrollTop = readScrollTop();
                const realData = dataRef.current;
                const estimizeStartIndex = Math.floor(scrollTop / estimateItemHeight);
                const startIndex = Math.max(
                    estimizeStartIndex - (estimizeStartIndex % 2 === 1 ? 3 : 2),
                    0,
                );

                /**
                 * 没有滚动容器时**整列表都渲染出来**。
                 *
                 * 之前的做法是截断成 fallbackRenderCount（50 条），
                 * 于是歌单里 800 首歌在部分环境下只剩前 50 首能看到，
                 * 后面全是一片空白 —— 看起来就像「歌单坏了」。
                 */
                const count = scrollElementRef.current
                    ? renderCountRef.current
                    : realData.length;

                setVirtualItems(
                    realData
                        .slice(startIndex, startIndex + count)
                        .map((item, index) => ({
                            rowIndex: startIndex + index,
                            dataItem: item,
                            top: (startIndex + index) * estimateItemHeight,
                        })),
                );
            },
            32,
            {
                trailing: true,
                leading: true,
            },
        ),
        [],
    );

    useEffect(() => {
        scrollHandler();
    }, [data]);

    /**
     * 挂上滚动监听。
     *
     * 用 useLayoutEffect：它比 useEffect 先跑，
     * 这样首屏渲染出来就已经是「当前滚动位置对应的窗口」，
     * 不会先闪一下前 50 条再跳。
     */
    useLayoutEffect(() => {
        // 外面可能已经用 setScrollElement 指定过了，别覆盖
        if (!scrollElementRef.current) {
            const element = resolveRef.current?.();
            if (element) {
                scrollElementRef.current = element;
            }
        }
        scrollElementRef.current?.addEventListener("scroll", scrollHandler);
        // 页面本身的滚动也兜一下：有些环境滚的是 window 而不是容器
        window.addEventListener("scroll", scrollHandler, { passive: true });
        scrollHandler();

        return () => {
            scrollElementRef.current?.removeEventListener?.("scroll", scrollHandler);
            window.removeEventListener("scroll", scrollHandler);
            scrollElementRef.current = undefined;
        };
    }, []);

    function setScrollElement(scrollElement: HTMLElement) {
        scrollElementRef.current?.removeEventListener("scroll", scrollHandler);
        scrollElementRef.current = scrollElement;
        if (scrollElement) {
            scrollElement.addEventListener("scroll", scrollHandler);
            scrollHandler();
        }
    }

    function scrollToIndex(index: number, behavior?: ScrollBehavior) {
        const top = readOffset() + estimateItemHeight * index;
        const element = scrollElementRef.current;
        if (element) {
            element.scrollTo({ top, behavior });
            return;
        }
        window.scrollTo({ top, behavior });
    }

    return {
        virtualItems,
        totalHeight,
        startTop: virtualItems[0]?.top ?? 0,
        setScrollElement,
        scrollToIndex,
    };
}
