/** 窗口尺寸（CSS 像素） */
export interface IEffectSize {
    width: number;
    height: number;
}

/**
 * 一个可视化效果。
 *
 * 所有效果共用同一份 `IVisualization.IAudioFrame` 与同一套引擎，
 * 不得各自取数——新增第 9 个效果只能改一个效果文件 + 注册表一行。
 */
export interface IVisualizationEffect {
    /** 效果 id，如 "bars" */
    id: string;
    /** i18n key，用于设置页显示名称 */
    nameKey: string;
    /**
     * 残影：每帧擦掉旧画面的比例 0..1。
     *
     * 0（默认）= 引擎每帧清屏，画面干净；
     * >0 = 引擎不清屏，改用 `destination-out` 把上一帧的透明度削掉一点，
     * 于是拖出余韵。**越小残影越长**（0.03 只剩一丝，0.2 几乎立刻干净）。
     *
     * 为什么不直接刷一层背景色：那样在浅色主题下会盖住画面，
     * 而叠加混合（lighter）又会把刷出来的底色推到纯白 —— 画面直接糊掉。
     * 削透明度与主题无关，深浅色下表现一致。
     */
    trail?: number;
    /** 初始化（画布尺寸变化时也可能被再次调用） */
    init?(ctx: CanvasRenderingContext2D, size: IEffectSize): void;
    /** 画一帧 */
    render(
        ctx: CanvasRenderingContext2D,
        size: IEffectSize,
        frame: IVisualization.IAudioFrame,
        colors: IVisualization.IThemeColors,
    ): void;
    /** 切换效果时清理内部状态 */
    reset?(): void;
}
