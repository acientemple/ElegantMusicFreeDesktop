import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    buildLissajousPoints,
    lissajousDelay,
} from "./phaseLissajous/pure.ts";
import { buildMelodyProfile } from "./melody/pure.ts";

/** 采样点数 */
const POINT_COUNT = 320;

/**
 * 相位李萨如 —— 把一段声音画成它自己的图形。
 *
 * 李萨如图形取两个正弦的组合：x = A·sin(at + δ)，y = A·sin(bt)。
 * 这里不用正弦，而是直接用**真实的时域波形**：
 * x 轴取波形的前段，y 轴取波形延迟若干点后的后段。
 *
 * 于是画面画的是「这段声音自己跟自己差多少拍」——
 * 单音是斜线，复调是复杂的环，节奏断裂时图形会撕开。
 * 延迟量由谱流量决定：音乐越是「在动」，延迟拉得越开，图形越复杂。
 *
 * 与 `oscilloscope`（示波器）的区别：示波器把波形**摊平成一条线**，
 * 这里保留了两个时间点之间的关系 —— 是同一段声音的相位结构。
 */
export function createPhaseLissajousEffect(): IVisualizationEffect {
    /** 复用的采样点缓冲 */
    const points = new Float32Array(POINT_COUNT * 2);
    /** 上一帧频谱 */
    let previousSpectrum: Uint8Array | null = null;
    /** 平滑后的延迟量 */
    let smoothedDelay = 1;

    return {
        id: "phaseLissajous",
        nameKey: "settings.visualization.effect.phaseLissajous",

        render(ctx, size, frame, colors) {
            const waveform = frame.waveform;
            if (!waveform || waveform.length === 0) {
                return;
            }

            // ── 旋律特征：谱流量决定延迟 ──
            const profile = buildMelodyProfile(
                frame.frequency,
                previousSpectrum,
            );
            if (frame.frequency && frame.frequency.length) {
                previousSpectrum = new Uint8Array(frame.frequency);
            }

            const targetDelay = lissajousDelay(profile.flux, waveform.length);
            // 平滑：延迟量跳变会让图形瞬间撕裂，慢慢跟过去更好看
            smoothedDelay += (targetDelay - smoothedDelay) * 0.12;

            const count = buildLissajousPoints(
                waveform,
                smoothedDelay,
                POINT_COUNT,
                1,
                points,
            );
            if (count < 2) {
                return;
            }

            const cx = size.width / 2;
            const cy = size.height / 2;
            const radius = Math.min(size.width, size.height) * 0.42;

            // ── 背景刻度环：让图形有个参照 ──
            ctx.save();
            ctx.strokeStyle = withAlpha(colors.primary, 0.16);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, radius * 0.6, 0, Math.PI * 2);
            ctx.stroke();

            // ── 图形本体 ──
            // 笔触分成两层：外层宽而柔做辉光，内层细而亮
            const hue = (profile.centroid - 0.5) * 90;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            ctx.strokeStyle = shiftHue(colors.primary, hue);
            ctx.globalAlpha = 0.22 + profile.flux * 0.3;
            ctx.lineWidth = 8;
            ctx.shadowColor = colors.primary;
            ctx.shadowBlur = 16 + profile.flux * 20;
            ctx.beginPath();
            ctx.moveTo(cx + points[0] * radius, cy + points[1] * radius);
            for (let i = 1; i < count; i++) {
                ctx.lineTo(
                    cx + points[i * 2] * radius,
                    cy + points[i * 2 + 1] * radius,
                );
            }
            ctx.stroke();

            ctx.globalAlpha = 0.55;
            ctx.strokeStyle = withAlpha(colors.text, 0.95);
            ctx.lineWidth = 1.4;
            ctx.shadowBlur = 0;
            ctx.stroke();

            // ── 中心核：随低频脉动 ──
            const coreRadius = radius * (0.04 + profile.low * 0.09);
            const glow = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                Math.max(1, coreRadius * 3),
            );
            glow.addColorStop(0, withAlpha(colors.text, 0.6));
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.globalAlpha = 1;
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, coreRadius * 3, 0, Math.PI * 2);
            ctx.fill();

            ctx.restore();
        },

        reset() {
            smoothedDelay = 1;
            previousSpectrum = null;
        },
    };
}
