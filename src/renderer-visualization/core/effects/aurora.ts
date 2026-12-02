import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    computeAuroraDrive,
    computeAuroraLayerAlpha,
    createAuroraLayers,
    createAuroraRibbon,
    resolveAuroraGradientRange,
    resolveAuroraTransform,
    updateAuroraRibbon,
    type IAuroraRibbon,
} from "./aurora/pure.ts";
import { createImpulseTracker, sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 极光 —— 参考 SoundSpectrum「Aurora」的视觉语言：
 * 几条缓缓流动的光幕横铺在画面里，亮度随音乐起伏，
 * 节拍来的时候整幕往上涌一下，像极光被风吹开。
 *
 * 和别的效果的区别：
 * - `wireframe` / `scenery` 画的是**结构**（网格、多面体），这里是**光**；
 * - `fluid` 是低分辨率格子的涡旋，这里是平滑的带状渐变，没有格子感；
 * - 冲击不只改透明度：亮度爆发、光幕上涌、画面推近、轻微抖动一起上。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 96;
/** 光幕层数：每层一条渐变，5 层以内才划算 */
const LAYER_COUNT = 4;

export function createAuroraEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /**
     * 光幕流动用的时间。
     *
     * 与 `time` 分开，是因为光幕的流速必须由音乐决定：
     * 安静时帘子几乎停住，音乐起来才被推着走。
     * 直接用真实时间的话，极光就是一条永远在飘的绸带，跟音乐没关系。
     */
    let flowTime = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 光幕层（参数固定，不随帧变化） */
    const layers = createAuroraLayers(LAYER_COUNT);
    /** 冲击追踪器：节拍 → 亮度爆发 + 上涌 + 推近 + 抖动 */
    const tracker = createImpulseTracker({ zoomAmount: 0.1 });
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的光幕缓冲 */
    let ribbon: IAuroraRibbon = createAuroraRibbon(PROFILE_COLUMNS);

    return {
        id: "aurora",
        nameKey: "settings.visualization.effect.aurora",
        // 残影：光幕本来就柔和，留一点余韵更像极光在飘
        trail: 0.035,

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            // ── 时间推进 ──
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
                time += dt;
            }
            lastTimestamp = now;

            // ── 冲击：亮度 / 尺度 / 位置三个维度 ──
            const { pulse, flash, shake, zoom } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            // ── 频谱 ──
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const drive = computeAuroraDrive(profile);

            // 光幕的流速跟着低频能量走：响的时候帘子跑得快，
            // 安静下来几乎凝固。
            flowTime += dt * (0.1 + drive.brightness * 1.5 + pulse * 0.6);

            const transform = resolveAuroraTransform(
                size.width,
                size.height,
                shake,
                zoom,
                time,
            );

            // 低频 → 整体亮度；节拍 → 亮度爆发 + 爆闪
            const brightness = Math.min(
                1,
                0.32 + drive.brightness * 0.5 + pulse * 0.4 + flash * 0.35,
            );
            // 中频 → 光幕高度；节拍时帘子撑得更开
            const bandHeight =
                size.height * (0.16 + drive.height * 0.44) * (1 + pulse * 0.2);
            // 振幅：节拍时波形张得更开
            const amplitude =
                size.height * (0.04 + drive.height * 0.1) * (1 + pulse * 0.45);
            // 上涌：节拍把整幕往上顶
            const surge = Math.min(1, pulse * 0.85 + flash * 0.3);

            ctx.save();
            // 位置 + 尺度：抖动位移 + 围绕画面中心推近
            ctx.translate(transform.offsetX, transform.offsetY);
            ctx.translate(size.width / 2, size.height / 2);
            ctx.scale(transform.scale, transform.scale);
            ctx.translate(-size.width / 2, -size.height / 2);

            // 半透明叠加：几层光幕摞在一起的地方更厚实（极光的本体就是辉光）。
            //
            // **不能用 `lighter`（加色）**：加色是「把颜色加起来」，
            // 配上慢速残影（每帧只擦掉一点点）会一路累积到纯白，
            // 几层帘子最后糊成一片什么形状都看不出来。
            // 普通叠加是「后画的盖住先画的」，亮度有上限，才留得住帘子的层次。
            ctx.globalCompositeOperation = "source-over";

            for (let i = 0; i < layers.length; i++) {
                const layer = layers[i];
                updateAuroraRibbon(ribbon, layer, size.width, size.height, {
                    time: flowTime,
                    detail: drive.detail,
                    surge,
                    amplitude,
                    bandHeight: bandHeight * layer.heightScale,
                });
                if (ribbon.columns < 2) {
                    continue;
                }

                // 越靠前的层越亮
                const alpha = computeAuroraLayerAlpha(i, layers.length);
                const color = shiftHue(colors.primary, layer.hueShift);

                // 垂直渐变：上边缘亮 → 下边缘淡出。
                // 范围夹在画布内：光幕比屏幕高时，不能让整屏都落在渐变最亮的一头。
                const range = resolveAuroraGradientRange(
                    ribbon.minTop,
                    ribbon.maxBottom,
                    size.height,
                );
                const gradient = ctx.createLinearGradient(
                    0,
                    range.top,
                    0,
                    range.bottom,
                );
                gradient.addColorStop(
                    0,
                    withHueAlpha(color, Math.min(1, brightness * alpha)),
                );
                gradient.addColorStop(
                    0.42,
                    withHueAlpha(color, Math.min(1, brightness * alpha * 0.45)),
                );
                gradient.addColorStop(1, withHueAlpha(color, 0));

                ctx.fillStyle = gradient;
                ctx.beginPath();
                ctx.moveTo(0, ribbon.tops[0]);
                for (let col = 1; col < ribbon.columns; col++) {
                    ctx.lineTo(
                        (col / (ribbon.columns - 1)) * size.width,
                        ribbon.tops[col],
                    );
                }
                for (let col = ribbon.columns - 1; col >= 0; col--) {
                    ctx.lineTo(
                        (col / (ribbon.columns - 1)) * size.width,
                        ribbon.bottoms[col],
                    );
                }
                ctx.closePath();
                ctx.fill();
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            flowTime = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
            ribbon = createAuroraRibbon(PROFILE_COLUMNS);
        },
    };
}
