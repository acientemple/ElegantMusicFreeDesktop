import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    harmonicRingAlpha,
    harmonicRingCount,
    harmonicRingFrequencies,
    harmonicRingRadiusRatio,
} from "./harmonicRings/pure.ts";
import { buildMelodyProfile, hzToBin } from "./melody/pure.ts";

/**
 * 谐波环带 —— 把一个音里的谐波列画成同心圆。
 *
 * 一条乐音的频谱不是一根线，而是一串整数倍的峰（基频 + 2 次 + 3 次…）。
 * 这个效果把那串峰画成一圈圈同心环：
 * 环的**数量**对应谐波的个数，环的**亮度**对应那一阶谐波有多强。
 *
 * 于是音色厚不厚、声音亮不亮，一眼就能看出来；
 * 旋律换到另一个音，整圈环会重新排布。
 */

/** 上一帧频谱 */
let previousSpectrum: Uint8Array | null = null;

export function createHarmonicRingsEffect(): IVisualizationEffect {
    previousSpectrum = null;

    return {
        id: "harmonicRings",
        nameKey: "settings.visualization.effect.harmonicRings",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            const profile = buildMelodyProfile(frequency, previousSpectrum);
            previousSpectrum = new Uint8Array(frequency);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const base = Math.min(size.width, size.height) * 0.44;

            const hasPitch = profile.pitch > 0;
            const ringCount = harmonicRingCount(profile.harmonic, hasPitch);
            // 有音高时按谐波列画；没音高时退回三段频带
            const frequencies = hasPitch
                ? harmonicRingFrequencies(profile.pitch, ringCount)
                : [];

            ctx.save();
            ctx.lineCap = "round";

            for (let index = 0; index < ringCount; index++) {
                let energy = 0;
                if (hasPitch) {
                    const hz = frequencies[index];
                    const bin = hzToBin(hz, frequency.length);
                    if (bin >= 0 && bin < frequency.length) {
                        // 取邻域最大值：谐波峰在频谱上会有几格宽
                        energy = Math.max(
                            frequency[Math.max(0, bin - 1)],
                            frequency[bin],
                            frequency[Math.min(frequency.length - 1, bin + 1)],
                        ) / 255;
                    }
                } else {
                    // 退回模式：用低/中/高三段的能量
                    const bands = [profile.low, profile.mid, profile.high];
                    energy = bands[index] ?? 0;
                }

                const alpha = harmonicRingAlpha(energy, profile.harmonic);
                if (alpha <= 0.04) {
                    continue;
                }
                const radius =
                    base * (0.12 + harmonicRingRadiusRatio(index, ringCount) * 0.88);

                // 外层辉光
                ctx.strokeStyle = withAlpha(
                    shiftHue(colors.primary, -index * 8),
                    alpha * 0.25,
                );
                ctx.lineWidth = 7;
                ctx.beginPath();
                ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                ctx.stroke();

                // 内层亮环
                ctx.strokeStyle = withAlpha(
                    energy > 0.6 ? colors.text : shiftHue(colors.primary, -index * 8),
                    Math.min(1, alpha * 1.2),
                );
                ctx.lineWidth = 1.6 + alpha * 1.8;
                ctx.beginPath();
                ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                ctx.stroke();
            }

            // 中心：音高信息本身（估不出来就退回低频能量）
            const coreRadius = base * (0.05 + profile.low * 0.1);
            const glow = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                Math.max(1, coreRadius * 3),
            );
            glow.addColorStop(0, withAlpha(colors.text, 0.7));
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, coreRadius * 3, 0, Math.PI * 2);
            ctx.fill();

            // 音高读数：让「估到的是哪个音」一目了然
            if (hasPitch) {
                ctx.globalAlpha = 0.85;
                ctx.fillStyle = withAlpha(colors.text, 0.9);
                ctx.font = `${Math.max(11, Math.round(base * 0.09))}px sans-serif`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(
                    `${Math.round(profile.pitch)}Hz`,
                    cx,
                    cy - base * 0.02,
                );
            }

            ctx.restore();
        },

        reset() {
            previousSpectrum = null;
        },
    };
}
