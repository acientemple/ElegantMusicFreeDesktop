import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    computeSpectrumBands,
    createImpulseTracker,
    sampleSpectrumProfile,
    spectrumPeakValue } from "./shared/pure.ts";
import {
    buildSilkGeometry,
    createSilkLayers,
    sampleSilkSculpture,
    silkFoldBrightness,
    silkFoldPhase,
    SILK_SEGMENTS,
} from "./silk/pure.ts";

/**
 * 极光绸缎 —— 几条竖直垂下的缎面在风里飘，
 * 缎面上有一道道高光随音乐明灭，像被灯光照着的丝绸。
 *
 * 和 `aurora`（极光）的区别：
 * - `aurora` 是**横着铺开**的光幕，柔、弥散、没有明确的边界；
 * - 这里缎面是**竖着垂下**的，有清楚的左右边缘和沿高度走向的褶皱高光，
 *   形态语言更接近布料而不是极光。
 *
 * 冲击不只改亮度：节拍来时缎面整体涨开、褶皱加快、画面轻微推近。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createSilkEffect(): IVisualizationEffect {
    const layers = createSilkLayers();
    const tracker = createImpulseTracker({ zoomAmount: 0.08 });
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 频谱雕塑缓冲：每层一片一个能量值 */
    let sculpture = new Float32Array(SILK_SEGMENTS);
    let time = 0;
    let lastTimestamp = 0;

    return {
        id: "silk",
        nameKey: "settings.visualization.effect.silk",
        // 残影：缎面的高光拖一点余韵，更像丝绸的反光
        trail: 0.04,

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
                time += dt;
            }
            lastTimestamp = now;

            const { pulse, flash } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const bands = computeSpectrumBands(profile);

            // 低频 → 摆动幅度；中频 → 缎面宽度；高频 → 高光闪烁
            //
            // 摆动不只看低频：**整段音乐的响度**也要算数。
            // 只挂低频的话，一首中频为主的歌会让绸缎几乎静止 ——
            // 音乐明明在响，绸子却不动，那就成了「按自己的节奏在行动」。
            const overall = spectrumPeakValue(profile);
            const swayEnergy = Math.min(
                1,
                bands.low * 1.1 + overall * 0.8 + pulse * 0.4,
            );
            const widthEnergy = Math.min(1, bands.mid * 1.2 + pulse * 0.35);
            const shimmer = Math.min(1, bands.high * 1.3);
            // 褶皱的明暗对比度：安静时褶皱是一片均匀的暗，
            // 没有「高光在跑」这回事 —— 音乐起来，高光才从褶皱里浮出来。
            const foldContrast = Math.min(1, shimmer * 1.8 + pulse * 0.4);

            ctx.save();

            for (let i = 0; i < layers.length; i++) {
                const layer = layers[i];

                // ── 频谱塑形 ──
                // 每层绸缎负责一段频段，层内高度对应频率：
                // 低频重的歌把前面的绸缎顶起来，高频重的歌让后面的飘起来。
                sampleSilkSculpture(
                    profile,
                    i,
                    layers.length,
                    sculpture,
                    SILK_SEGMENTS,
                );

                const geometry = buildSilkGeometry(
                    layer,
                    time,
                    swayEnergy,
                    widthEnergy,
                    size.width,
                    SILK_SEGMENTS,
                    sculpture,
                );
                if (geometry.count < 2) {
                    continue;
                }

                const hue = shiftHue(colors.primary, layer.hueShift);
                // 越靠前的层越亮、越不透明
                const depth = layers.length > 1 ? i / (layers.length - 1) : 0;
                const bodyAlpha = 0.16 + (1 - depth) * 0.16 + pulse * 0.08;

                // ── 缎身 ──
                ctx.beginPath();
                for (let s = 0; s < geometry.count; s++) {
                    const y = (s / (geometry.count - 1)) * size.height;
                    const x = geometry.centers[s] - geometry.halfWidths[s];
                    if (s === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                for (let s = geometry.count - 1; s >= 0; s--) {
                    const y = (s / (geometry.count - 1)) * size.height;
                    ctx.lineTo(
                        geometry.centers[s] + geometry.halfWidths[s],
                        y,
                    );
                }
                ctx.closePath();
                ctx.fillStyle = withHueAlpha(hue, bodyAlpha);
                ctx.fill();

                // ── 褶皱高光 ──
                // 沿缎面走向的高光带，亮度按褶皱相位明灭。
                // 高频越强，高光越碎、越闪。
                //
                // 褶皱的推进速度跟着高频能量走：安静时褶皱几乎凝固，
                // 高光的位置则额外跟着频谱雕塑偏移 —— 音乐往哪一段走，
                // 高光就往哪一段挪。
                const foldTime = time * (0.06 + shimmer * 1.9);
                for (let s = 0; s < geometry.count - 1; s++) {
                    const v = s / (geometry.count - 1);
                    const phase = silkFoldPhase(
                        v,
                        foldTime,
                        layer.phase + sculpture[s] * 2.6,
                    );
                    const brightness = silkFoldBrightness(phase, foldContrast);
                    if (brightness < 0.35) {
                        continue;
                    }
                    const y0 = v * size.height;
                    const y1 = ((s + 1) / (geometry.count - 1)) * size.height;
                    const x0 = geometry.centers[s];
                    const x1 = geometry.centers[s + 1];
                    const alpha =
                        (brightness - 0.35) *
                        0.55 *
                        (0.45 + shimmer * 0.75 + flash * 0.5);

                    ctx.beginPath();
                    ctx.moveTo(x0, y0);
                    ctx.lineTo(x1, y1);
                    ctx.strokeStyle = withHueAlpha(hue, Math.min(0.9, alpha));
                    ctx.lineWidth = 1.6 + brightness * 2.2;
                    ctx.stroke();
                }

                // ── 边缘轮廓 ──
                // 一条细的亮边把缎面从背景里勾出来
                ctx.beginPath();
                for (let s = 0; s < geometry.count; s++) {
                    const y = (s / (geometry.count - 1)) * size.height;
                    const x = geometry.centers[s] + geometry.halfWidths[s];
                    if (s === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.strokeStyle = withHueAlpha(
                    shiftHue(colors.primary, layer.hueShift + 30),
                    0.34 + pulse * 0.22,
                );
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
            sculpture = new Float32Array(SILK_SEGMENTS);
        },
    };
}
