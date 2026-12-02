import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import { createImpulseTracker } from "./shared/pure.ts";
import {
    buildRadialBars,
    RADIAL_BAR_COUNT,
    radialBarAngle,
    radialBarLength,
    updateRadialEnvelope,
} from "./radialSpectrum/pure.ts";

/**
 * 环形频谱 —— 频谱围成一个环从中心向外长出来，
 * 低频在正上方，顺时针一路排到高频。
 *
 * 和别的效果的区别：
 * - `bars` 是横向的一排柱子，`spectrum` 是横向的山脊，这里是**圆形**的；
 * - `kaleido` 也用圆形布局，但那是频谱驱动的万花筒花纹，
 *   这里是一根根实打实的长度条，读数清楚得多。
 */

/** 柱子的最小内半径（占短边的比例） */
const INNER_RADIUS_RATIO = 0.16;
/** 柱子的最大长度（占短边的比例） */
const BAR_LENGTH_RATIO = 0.3;

export function createRadialSpectrumEffect(): IVisualizationEffect {
    const tracker = createImpulseTracker({ zoomAmount: 0.08 });
    /** 柱子的包络状态 */
    const bars = new Float32Array(RADIAL_BAR_COUNT);
    /** 本帧的频谱强度 */
    let targets = new Float32Array(RADIAL_BAR_COUNT);
    let rotation = 0;
    let lastTimestamp = 0;

    return {
        id: "radialSpectrum",
        nameKey: "settings.visualization.effect.radialSpectrum",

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
            }
            lastTimestamp = now;

            const { pulse } = tracker.update(frame.beat, frame.level, dt);

            // ── 频谱 → 柱子 ──
            if (targets.length !== RADIAL_BAR_COUNT) {
                targets = new Float32Array(RADIAL_BAR_COUNT);
            }
            const sampled = buildRadialBars(frequency, RADIAL_BAR_COUNT);
            targets.set(sampled);
            updateRadialEnvelope(bars, targets);

            // 环缓慢自转，节拍时转得更快。
            // 自转速度由整体能量决定：安静时环几乎停住，
            // 否则它就是一条与音乐无关的转盘。
            rotation += dt * (0.02 + frame.level * 0.45 + pulse * 0.9);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const shortSide = Math.min(size.width, size.height);
            const innerRadius = shortSide * INNER_RADIUS_RATIO * (1 + pulse * 0.08);
            const maxLength = shortSide * BAR_LENGTH_RATIO * (1 + pulse * 0.22);

            ctx.save();
            ctx.globalCompositeOperation = "lighter";

            // ── 柱子 ──
            for (let i = 0; i < RADIAL_BAR_COUNT; i++) {
                const value = bars[i];
                // 每根柱子都画：没有能量的地方画成最短的一根，
                // 圆环才是完整的一圈，像一台真的环形频谱仪
                const angle = radialBarAngle(i, RADIAL_BAR_COUNT, rotation);
                const length = radialBarLength(value, maxLength);
                const cos = Math.cos(angle);
                const sin = Math.sin(angle);

                const x0 = cx + cos * innerRadius;
                const y0 = cy + sin * innerRadius;
                const x1 = cx + cos * (innerRadius + length);
                const y1 = cy + sin * (innerRadius + length);

                // 低频在正上方，颜色从主色渐变到偏移色
                const hue = shiftHue(
                    colors.primary,
                    (i / RADIAL_BAR_COUNT) * 140 - 40,
                );

                // 柱身
                ctx.beginPath();
                ctx.moveTo(x0, y0);
                ctx.lineTo(x1, y1);
                ctx.strokeStyle = withHueAlpha(hue, 0.22 + value * 0.45);
                ctx.lineWidth = 2;
                ctx.stroke();

                // 柱尖的光点
                ctx.beginPath();
                ctx.arc(x1, y1, 1.4 + value * 2.6, 0, Math.PI * 2);
                ctx.fillStyle = withHueAlpha(hue, 0.5 + value * 0.5);
                ctx.fill();
            }

            // ── 中心核 ──
            const coreRadius = innerRadius * (0.82 + pulse * 0.3);
            const gradient = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                coreRadius,
            );
            gradient.addColorStop(0, withHueAlpha(colors.primary, 0.55 + pulse * 0.3));
            gradient.addColorStop(0.6, withHueAlpha(colors.primary, 0.16));
            gradient.addColorStop(1, withHueAlpha(colors.primary, 0));
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
            ctx.fill();

            // 内环：把中心核和柱子之间断开
            ctx.beginPath();
            ctx.arc(cx, cy, innerRadius * 0.96, 0, Math.PI * 2);
            ctx.strokeStyle = withHueAlpha(colors.primary, 0.28);
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.restore();
        },

        reset() {
            bars.fill(0);
            targets = new Float32Array(RADIAL_BAR_COUNT);
            rotation = 0;
            lastTimestamp = 0;
        },
    };
}
