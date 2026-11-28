/**
 * 网页版的页内音乐可视化浮层。
 *
 * 桌面版把可视化做成独立窗口（`src/renderer-visualization/`），
 * 浏览器没有多窗口能力，所以改成覆盖在播放器上方的一层 canvas。
 *
 * 效果引擎与 8 个效果**原样复用**桌面版那一份
 * （`@renderer-visualization/core/engine`），保证两端画面完全一致。
 * 唯一的差别是取帧方式：
 *
 * - 桌面版：主窗口分析器 → IPC → 扩展窗口
 * - 网页版：主窗口分析器 → 页内 message-bus → 本浮层
 *
 * 帧的形状、pull 模型、主题色同步全都走同一套接口，
 * 所以 `startVisualizationService()` 一行都不用改。
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { defaultVisualizationThemeColors } from "@/common/visualization-constant";
import useAppConfig from "@/hooks/useAppConfig";
import SvgAsset from "@/renderer/components/SvgAsset";
import { setVisualizationOverlayVisible, visualizationOverlayStore } from "@renderer/core/visualization/overlay-store";
import { useCurrentMusic } from "@renderer/core/track-player/hooks";
import { createEngine, type IEngine } from "@renderer-visualization/core/engine";
import {
    effectIds,
    effectRegistry,
} from "@renderer-visualization/core/effects";

import {
    getAppState,
    requestFrame,
    subscribeAppState,
    subscribeVisualizationFrame,
} from "../message-bus";

import "./VisualizationOverlay.scss";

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

/**
 * 浮层外壳。
 *
 * 引擎只在浮层显示时创建 —— 不可见时不跑 rAF，也不占 CPU。
 */
export default function VisualizationOverlay() {
    const visible = visualizationOverlayStore.useValue();

    if (!visible) {
        return null;
    }
    return <VisualizationCanvas></VisualizationCanvas>;
}

function VisualizationCanvas() {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const engineRef = useRef<IEngine | null>(null);
    /** 此音源无法可视化（跨域等） */
    const [unavailable, setUnavailable] = useState(false);

    // 引擎每帧要读这些值，放 ref 里避免每帧重建闭包
    const frameRef = useRef<IVisualization.IAudioFrame>(emptyFrame);
    const colorsRef = useRef<IVisualization.IThemeColors>(
        defaultVisualizationThemeColors,
    );
    const modeRef = useRef<string>("random");
    /** 不可可视化时不再取帧——那些帧永远用不上，只会白耗主窗口的 FFT */
    const pausedRef = useRef(false);

    const effect = useAppConfig("visualization.effect");
    const musicItem = useCurrentMusic();

    useEffect(() => {
        modeRef.current = effect;
    }, [effect]);

    // 主题色：主窗口侧监听主题包变化后同步过来
    useEffect(() => {
        const sync = (colors?: IVisualization.IThemeColors) => {
            if (colors) {
                colorsRef.current = colors;
            }
        };
        sync(getAppState().themeColors);
        return subscribeAppState((state) => {
            sync(state.themeColors);
        });
    }, []);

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
        const unsubscribe = subscribeVisualizationFrame(onFrame);

        // pull 模型：每帧向主窗口要一帧数据
        let rafId = 0;
        const tick = () => {
            rafId = requestAnimationFrame(tick);
            if (!document.hidden && !pausedRef.current) {
                requestFrame();
            }
        };
        rafId = requestAnimationFrame(tick);

        return () => {
            cancelAnimationFrame(rafId);
            unsubscribe();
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
        <div
            className="web-visualization-overlay"
            role="button"
            onClick={() => {
                setVisualizationOverlayVisible(false);
            }}
        >
            <div
                className="web-visualization-panel"
                onClick={(evt) => {
                    // 点面板本身不要关掉
                    evt.stopPropagation();
                }}
            >
                <div
                    className="web-visualization-close"
                    role="button"
                    title={t("common.close")}
                    onClick={() => {
                        setVisualizationOverlayVisible(false);
                    }}
                >
                    <SvgAsset iconName="x-mark"></SvgAsset>
                </div>
                <canvas
                    ref={canvasRef}
                    className="web-visualization-canvas"
                ></canvas>
                {unavailable ? (
                    <div className="web-visualization-unavailable">
                        {t("settings.visualization.unavailable")}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
