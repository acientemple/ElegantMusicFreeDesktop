import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    createPitchTrail,
    pitchToOctaveFraction,
    pitchToY,
    pushPitch,
    readPitch,
    TRAIL_MIN_PITCH,
    TRAIL_MAX_PITCH,
} from "./pitchTrails/pure.ts";
import { buildMelodyProfile } from "./melody/pure.ts";

/**
 * 音高轨迹 —— 把旋律画成一条曲线。
 *
 * 每一帧估一次基频，把这些音高连起来，就是**旋律的走向**：
 * 上坡是上行、下坡是下行、突然折返是跳了个八度。
 *
 * 别的效果画的是「此刻的声音有多响」，这个画的是「**音在往哪儿走**」——
 * 一首曲子是什么调、旋律是上行还是下行，一眼就能看出来。
 * 估不出音高的帧会留出断点（打击乐、噪声段落），断点本身也是信息。
 */

/** 纵轴的上下边距 */
const PADDING_TOP = 24;
const PADDING_BOTTOM = 24;

export function createPitchTrailsEffect(): IVisualizationEffect {
    const trail = createPitchTrail();
    /** 上一帧频谱 */
    let previousSpectrum: Uint8Array | null = null;
    /** 累计时间（秒），用来给横轴定位 */
    let elapsed = 0;
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;

    return {
        id: "pitchTrails",
        nameKey: "settings.visualization.effect.pitchTrails",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            const now = typeof performance !== "undefined" ? performance.now() : 0;
            const dt =
                lastTimestamp > 0 && now > lastTimestamp
                    ? Math.min(0.1, (now - lastTimestamp) / 1000)
                    : 0;
            lastTimestamp = now;
            elapsed += dt;

            const profile = buildMelodyProfile(frequency, previousSpectrum);
            previousSpectrum = new Uint8Array(frequency);

            // 每一帧记一个音高（估不出来就记 0，作为断点）
            pushPitch(trail, profile.pitch);

            const plotHeight = Math.max(20, size.height - PADDING_TOP - PADDING_BOTTOM);
            const points = trail.count;

            ctx.save();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            // ── 横向刻度线（八度） ──
            const octaveCount = Math.ceil(
                Math.log2(TRAIL_MAX_PITCH / TRAIL_MIN_PITCH),
            );
            for (let octave = 0; octave <= octaveCount; octave++) {
                const hz = TRAIL_MIN_PITCH * Math.pow(2, octave);
                const y =
                    PADDING_TOP +
                    pitchToY(hz, plotHeight, TRAIL_MIN_PITCH, TRAIL_MAX_PITCH);
                if (y < PADDING_TOP - 1 || y > PADDING_TOP + plotHeight + 1) {
                    continue;
                }
                ctx.strokeStyle = withAlpha(colors.primary, 0.12);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(size.width, y);
                ctx.stroke();
            }

            // ── 轨迹 ──
            // 从旧到新画，断点处不连（分段画）
            const stepX = size.width / Math.max(1, trail.capacity);
            let drawing = false;
            ctx.beginPath();
            for (let age = points - 1; age >= 0; age--) {
                const pitch = readPitch(trail, age);
                if (pitch <= 0) {
                    drawing = false;
                    continue;
                }
                const x = size.width - age * stepX;
                const y =
                    PADDING_TOP +
                    pitchToY(pitch, plotHeight, TRAIL_MIN_PITCH, TRAIL_MAX_PITCH);
                if (!drawing) {
                    ctx.moveTo(x, y);
                    drawing = true;
                } else {
                    ctx.lineTo(x, y);
                }
            }
            // 外层辉光
            ctx.strokeStyle = withAlpha(shiftHue(colors.primary, 0), 0.3);
            ctx.lineWidth = 7;
            ctx.stroke();
            // 内层亮线
            ctx.strokeStyle = withAlpha(colors.text, 0.95);
            ctx.lineWidth = 2;
            ctx.stroke();

            // ── 当前音高的高亮 ──
            if (profile.pitch > 0) {
                const y =
                    PADDING_TOP +
                    pitchToY(profile.pitch, plotHeight, TRAIL_MIN_PITCH, TRAIL_MAX_PITCH);
                ctx.fillStyle = withAlpha(colors.text, 0.9);
                ctx.beginPath();
                ctx.arc(size.width - 6, y, 4, 0, Math.PI * 2);
                ctx.fill();

                ctx.globalAlpha = 0.8;
                ctx.fillStyle = withAlpha(colors.text, 0.85);
                ctx.font = "12px sans-serif";
                ctx.textAlign = "right";
                ctx.textBaseline = "bottom";
                ctx.fillText(
                    `${Math.round(profile.pitch)} Hz`,
                    size.width - 14,
                    y - 6,
                );

                // 八度位置提示：旋律处在哪个八度
                const fraction = pitchToOctaveFraction(profile.pitch);
                ctx.textAlign = "left";
                ctx.textBaseline = "top";
                ctx.globalAlpha = 0.5;
                ctx.fillText(
                    `八度 ${(fraction * octaveCount).toFixed(1)}`,
                    8,
                    PADDING_TOP + 2,
                );
            }

            ctx.restore();
        },

        reset() {
            previousSpectrum = null;
            elapsed = 0;
            lastTimestamp = 0;
        },
    };
}
