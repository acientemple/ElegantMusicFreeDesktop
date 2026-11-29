/**
 * 移动端布局的判定。
 *
 * 断点必须与 `src/web/styles.scss` 里的 `@media (max-width: ...)` **保持一致**，
 * 否则会出现「CSS 已经切成移动端布局、JS 还按桌面版跑」的错位：
 * 比如 Tab 栏没渲染出来，但侧栏已经被 CSS 收进抽屉里了。
 */

/** 窄屏断点（px）。小于这个宽度算移动端。 */
export const MOBILE_BREAKPOINT = 768;

/** 当前视口是不是窄屏 */
export function isMobileViewport(): boolean {
    if (typeof window === "undefined") {
        return false;
    }
    return window.innerWidth < MOBILE_BREAKPOINT;
}

/**
 * 订阅窄屏状态的变化（转屏、窗口缩放）。
 *
 * @returns 取消订阅的函数
 */
export function subscribeMobileViewport(
    callback: (mobile: boolean) => void,
): () => void {
    if (typeof window === "undefined") {
        return () => undefined;
    }
    const handler = () => callback(isMobileViewport());
    window.addEventListener("resize", handler);
    window.addEventListener("orientationchange", handler);
    return () => {
        window.removeEventListener("resize", handler);
        window.removeEventListener("orientationchange", handler);
    };
}
