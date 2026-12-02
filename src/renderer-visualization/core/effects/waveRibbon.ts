import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import { createImpulseTracker } from "./shared/pure.ts";
import {
    buildRibbonPath,
    mirrorY,
    RIBBON_COUNT,
    RIBBON_SEGMENTS,
    sampleWaveform,
} from "./waveRibbon/pure.ts";

/**
 * 声波绸带 —— 几条示波器形状的绸带横铺在画面里，
 * 下面还有一层倒影，像丝绸搭在水面上的样子。
 *
 * 和别的效果的区别：
 * - `oscilloscope` 只有一条线，这里是**有厚度的绸带**加倒影；
 * - `ribbon`（光带）是沿 Z 轴铺开的三维带，这里是**平铺的波形带**；
 * - 几条绸带取波形的不同位置，彼此错开摆动，画面才有层次。
 */

/** 绸带的相位偏移 */
const PHASE_OFFSETS = [0, 0.17, 0.38, 0.61, 0.83];

export function createWaveRibbonEffect(): IVisualizationEffect {
    const tracker = createImpulseTracker({ zoomAmount: 0.06 });
    let lastTimestamp = 0;
    /** 复用的采样缓冲 */
    let samples = new Float32Array(RIBBON_SEGMENTS);

    return {
        id: "waveRibbon",
        nameKey: "settings.visualization.effect.waveRibbon",
        // 不留残影：绸带主体是半透明填充，残影会让它一层层累积成实心色块
        trail: 0,

        render(ctx, size, frame, colors) {
            const waveform = frame.waveform;
            if (!waveform || waveform.length === 0) {
                return;
            }

            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
            }
            lastTimestamp = now;

            const { pulse, flash } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            const baseline = size.height * 0.5;
            const maxAmplitude =
                size.height * (0.2 + frame.level * 0.26) * (1 + pulse * 0.35);

            ctx.save();

            for (let r = 0; r < RIBBON_COUNT; r++) {
                if (samples.length !== RIBBON_SEGMENTS) {
                    samples = new Float32Array(RIBBON_SEGMENTS);
                }
                const phase = PHASE_OFFSETS[r % PHASE_OFFSETS.length];
                const data = sampleWaveform(waveform, RIBBON_SEGMENTS, phase);

                // 越靠后的绸带越暗、越细
                const depth = RIBBON_COUNT > 1 ? r / (RIBBON_COUNT - 1) : 0;
                const amplitude = maxAmplitude * (1 - depth * 0.45);
                const thickness = (5 - depth * 2.2) * (1 + pulse * 0.5);
                const hue = shiftHue(colors.primary, (r - RIBBON_COUNT / 2) * 26);

                const path = buildRibbonPath(
                    data,
                    baseline,
                    amplitude,
                    thickness,
                );
                if (path.count < 2) {
                    continue;
                }

                // ── 绸带本体 ──
                ctx.beginPath();
                for (let i = 0; i < path.count; i++) {
                    const x = (i / (path.count - 1)) * size.width;
                    if (i === 0) {
                        ctx.moveTo(x, path.top[i]);
                    } else {
                        ctx.lineTo(x, path.top[i]);
                    }
                }
                for (let i = path.count - 1; i >= 0; i--) {
                    const x = (i / (path.count - 1)) * size.width;
                    ctx.lineTo(x, path.bottom[i]);
                }
                ctx.closePath();
                ctx.fillStyle = withHueAlpha(
                    hue,
                    0.2 - depth * 0.1 + flash * 0.1,
                );
                ctx.fill();

                // ── 亮边：绸带的上缘被照亮 ──
                ctx.beginPath();
                for (let i = 0; i < path.count; i++) {
                    const x = (i / (path.count - 1)) * size.width;
                    if (i === 0) {
                        ctx.moveTo(x, path.top[i]);
                    } else {
                        ctx.lineTo(x, path.top[i]);
                    }
                }
                ctx.strokeStyle = withHueAlpha(
                    hue,
                    0.85 - depth * 0.4 + flash * 0.15,
                );
                ctx.lineWidth = 1.2;
                ctx.stroke();

                // ── 倒影：整条带子关于基线镜像，淡一些 ──
                ctx.beginPath();
                for (let i = 0; i < path.count; i++) {
                    const x = (i / (path.count - 1)) * size.width;
                    const y = mirrorY(path.top[i], baseline);
                    if (i === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                for (let i = path.count - 1; i >= 0; i--) {
                    const x = (i / (path.count - 1)) * size.width;
                    ctx.lineTo(x, mirrorY(path.bottom[i], baseline));
                }
                ctx.closePath();
                ctx.fillStyle = withHueAlpha(hue, 0.1 - depth * 0.05);
                ctx.fill();

                ctx.beginPath();
                for (let i = 0; i < path.count; i++) {
                    const x = (i / (path.count - 1)) * size.width;
                    const y = mirrorY(path.top[i], baseline);
                    if (i === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.strokeStyle = withHueAlpha(
                    hue,
                    0.3 - depth * 0.14,
                );
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            ctx.restore();
        },

        reset() {
            samples = new Float32Array(RIBBON_SEGMENTS);
            lastTimestamp = 0;
        },
    };
}
