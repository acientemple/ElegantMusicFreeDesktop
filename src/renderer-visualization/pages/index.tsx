import { useEffect, useRef, useState } from "react";
import "./index.scss";
import { useTranslation } from "react-i18next";

import useAppConfig from "@/hooks/useAppConfig";
import messageBus, {
    useAppStatePartial,
} from "@shared/message-bus/renderer/extension";
import visualizationWindow from "@shared/visualization-window/renderer";
import { createEngine, type IEngine } from "@renderer-visualization/core/engine";
import {
    effectIds,
    effectRegistry,
} from "@renderer-visualization/core/effects";
import { defaultVisualizationThemeColors } from "@/common/visualization-constant";
import { visualizationWindowSizePresets } from "@/common/constant";
import WindowResizeHandles from "../components/WindowResize";

/** 还没有收到任何帧时的占位帧 */
const emptyFrame: IVisualization.IAudioFrame = {
    frequency: new Uint8Array(256),
    waveform: new Uint8Array(256),
    level: 0,
    beat: 0,
    bpm: 0,
    playing: false,
    available: false,
    state: "idle",
};

/** 鼠标静止多久后隐藏光标（毫秒） */
const CURSOR_IDLE_DELAY = 2000;

/**
 * 可视化窗口页面。
 *
 * 窗口能做三件事：拖边缘缩放、右键弹菜单（换效果 / 切尺寸 / 全屏 / 关闭）、
 * F11 全屏。全屏时画面铺不透明底色 —— 窗口本身是透明窗口，
 * 不铺底就会透出桌面壁纸。
 */
export default function VisualizationPage() {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const engineRef = useRef<IEngine | null>(null);
    /** 此音源无法可视化（跨域等） */
    const [unavailable, setUnavailable] = useState(false);
    /** 当前是不是全屏 */
    const [fullScreen, setFullScreen] = useState(false);

    // 引擎每帧要读这些值，放 ref 里避免每帧重建闭包
    const frameRef = useRef<IVisualization.IAudioFrame>(emptyFrame);
    const colorsRef = useRef<IVisualization.IThemeColors>(
        defaultVisualizationThemeColors,
    );
    const modeRef = useRef<string>("random");
    /** 不可可视化时不再取帧——那些帧永远用不上，只会白耗主窗口的 FFT */
    const pausedRef = useRef(false);
    /** 全屏状态（引擎每帧要读） */
    const fullScreenRef = useRef(false);

    const effect = useAppConfig("visualization.effect");
    const themeColors = useAppStatePartial("themeColors");
    const musicItem = useAppStatePartial("musicItem");

    useEffect(() => {
        modeRef.current = effect;
    }, [effect]);

    colorsRef.current = themeColors ?? defaultVisualizationThemeColors;

    // ── 全屏 ──
    useEffect(() => {
        let disposed = false;
        visualizationWindow.isFullScreen().then((state) => {
            if (!disposed) {
                setFullScreen(state);
                fullScreenRef.current = state;
            }
        });
        const unsubscribe = visualizationWindow.onFullScreenChange((state) => {
            setFullScreen(state);
            fullScreenRef.current = state;
        });
        return () => {
            disposed = true;
            unsubscribe();
        };
    }, []);

    // 全屏时给 body 挂个类：铺不透明底色、藏起缩放条
    useEffect(() => {
        document.body.classList.toggle(
            "visualization-fullscreen",
            fullScreen,
        );
        // 底色用主题的背景色，跟引擎在画布底下铺的那层保持一致 ——
        // 两边颜色不一样的话，画面边缘会露出一圈色差。
        document.body.style.background = fullScreen
            ? (colorsRef.current.background || "#000000")
            : "";
    }, [fullScreen, themeColors]);

    // ── 全屏时鼠标静止就藏起来 ──
    useEffect(() => {
        if (!fullScreen) {
            document.body.classList.remove("visualization-cursor-hidden");
            return;
        }
        let timer = 0;
        const hide = () => {
            document.body.classList.add("visualization-cursor-hidden");
        };
        const wake = () => {
            document.body.classList.remove("visualization-cursor-hidden");
            window.clearTimeout(timer);
            timer = window.setTimeout(hide, CURSOR_IDLE_DELAY);
        };
        wake();
        window.addEventListener("pointermove", wake);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("pointermove", wake);
            document.body.classList.remove("visualization-cursor-hidden");
        };
    }, [fullScreen]);

    // ── F11 切全屏 ──
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "F11") {
                e.preventDefault();
                visualizationWindow.setFullScreen(!fullScreenRef.current);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
        };
    }, []);

    // ── 右键菜单 ──
    useEffect(() => {
        const onContextMenu = (e: MouseEvent) => {
            e.preventDefault();
            visualizationWindow.showContextMenu({
                x: e.screenX,
                y: e.screenY,
                current: modeRef.current,
                fullScreen: fullScreenRef.current,
                effects: [
                    {
                        id: "random",
                        label: t("settings.visualization.effect.random"),
                    },
                    ...effectIds.map((id) => ({
                        id,
                        label: t(`settings.visualization.effect.${id}`),
                    })),
                ],
                sizes: visualizationWindowSizePresets.map((size) => ({
                    key: size.key,
                    // 像素值直接拼在文案后面：i18n 只负责「小/中/大」，
                    // 尺寸是数字，跟着语言走没意义
                    label: `${t(`settings.visualization.size.${size.key}`)} (${size.width}×${size.height})`,
                    width: size.width,
                    height: size.height,
                })),
                labels: {
                    effect: t("settings.visualization.menu.effect"),
                    size: t("settings.visualization.menu.size"),
                    fullScreen: t("settings.visualization.menu.full_screen"),
                    exitFullScreen: t(
                        "settings.visualization.menu.exit_full_screen",
                    ),
                    close: t("settings.visualization.menu.close"),
                },
            });
        };
        window.addEventListener("contextmenu", onContextMenu);
        return () => {
            window.removeEventListener("contextmenu", onContextMenu);
        };
    }, [t]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }

        const engine = createEngine(canvas, {
            getMode: () => modeRef.current,
            getAllIds: () => effectIds,
            getFrame: () => frameRef.current,
            getColors: () => colorsRef.current,
            // 全屏时铺不透明底色
            getOpaque: () => fullScreenRef.current,
            registry: effectRegistry,
        });
        engineRef.current = engine;

        const onFrame = (frame: IVisualization.IAudioFrame) => {
            frameRef.current = frame;
            // 只有 truly 不支持（跨域）才提示；「还没开始播 / 换歌中」是 idle，
            // 不该弹「此音源无法可视化」——那会让每首歌加载时都闪一次错误。
            const isUnavailable = frame.state === "unsupported";
            pausedRef.current = isUnavailable;
            setUnavailable(isUnavailable);
            if (isUnavailable) {
                engineRef.current?.pause();
            } else {
                engineRef.current?.resume();
            }
        };
        messageBus.onVisualizationFrame(onFrame);

        // pull 模型：每帧向主窗口要一帧数据。
        // 主窗口最小化时它的 rAF 会被节流，但 IPC 回调不受影响，
        // 所以主窗口隐藏时可视化依然在动。
        let rafId = 0;
        const tick = () => {
            rafId = requestAnimationFrame(tick);
            if (!document.hidden && !pausedRef.current) {
                messageBus.requestFrame();
            }
        };
        rafId = requestAnimationFrame(tick);

        return () => {
            cancelAnimationFrame(rafId);
            messageBus.offVisualizationFrame(onFrame);
            engine.destroy();
            engineRef.current = null;
        };
    }, []);

    // 换歌时通知引擎：随机模式下换一个效果
    useEffect(() => {
        engineRef.current?.notifyMusicChanged();
    }, [musicItem]);

    // 效果选择变化时立刻换效果
    useEffect(() => {
        engineRef.current?.setEffect(effect);
    }, [effect]);

    return (
        <div className="visualization-page">
            <canvas ref={canvasRef} className="visualization-canvas"></canvas>
            {unavailable && (
                <div className="visualization-unavailable">
                    {t("settings.visualization.unavailable")}
                </div>
            )}
            {!fullScreen && <WindowResizeHandles></WindowResizeHandles>}
        </div>
    );
}
