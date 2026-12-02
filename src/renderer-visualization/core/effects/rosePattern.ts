import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    buildRoseRing,
    roseRingCount,
    ROSE_SAMPLES,
} from "./rosePattern/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 声纹玫瑰 —— 把频谱绕成一朵花。
 *
 * 极坐标下，角度对应频谱的位置（低频在一侧、高频在另一侧），
 * 半径对应该频段的能量 —— 花瓣的形状**就是频谱本身**。
 * 旋律变了个音，花瓣就长成那个音的样子；副歌涌上来时整朵花炸开。
 *
 * 和 `kaleido`（万花筒）的区别：万花筒是**镜像对称**，
 * 一条波形被切成若干扇区互为镜像；这里是**连续绕圈**，
 * 一圈走完整个频谱，低频与高频在花的左右两端相遇。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;

export function createRosePatternEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的采样点缓冲 */
    const points = new Float32Array(ROSE_SAMPLES * 2);
    /** 累计旋转角 */
    let rotation = 0;
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;

    return {
        id: "rosePattern",
        nameKey: "settings.visualization.effect.rosePattern",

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

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            // 整体能量：决定花瓣圈数与旋转快慢
            let energy = 0;
            for (let i = 0; i < profile.length; i++) {
                if (profile[i] > energy) {
                    energy = profile[i];
                }
            }
            const rings = roseRingCount(energy);
            rotation += dt * (0.25 + energy * 0.9);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const base = Math.min(size.width, size.height) * 0.3;

            ctx.save();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            for (let ring = 0; ring < rings; ring++) {
                // 每圈的相位错开 —— 错开量按花瓣数均分，得到层层花瓣
                const offset = (ring / rings) * Math.PI * 2;
                buildRoseRing(
                    profile,
                    offset,
                    rotation + ring * 0.22,
                    base * (1 - ring * 0.11),
                    0.75,
                    points,
                );

                const hue = ring * 16 - 12;
                const fade = 1 - ring / (rings + 1);

                // 外层：宽而柔的一笔，做辉光
                ctx.strokeStyle = shiftHue(colors.primary, hue);
                ctx.globalAlpha = Math.min(1, 0.22 + fade * 0.28);
                ctx.lineWidth = 5 - ring;
                ctx.shadowColor = colors.primary;
                ctx.shadowBlur = 12;
                ctx.beginPath();
                ctx.moveTo(cx + points[0], cy + points[1]);
                for (let i = 1; i < ROSE_SAMPLES; i++) {
                    ctx.lineTo(cx + points[i * 2], cy + points[i * 2 + 1]);
                }
                ctx.closePath();
                ctx.stroke();

                // 内层：细而亮的一笔
                ctx.globalAlpha = Math.min(1, 0.4 + fade * 0.45);
                ctx.strokeStyle = withAlpha(colors.text, 0.9);
                ctx.lineWidth = 1.2;
                ctx.shadowBlur = 0;
                ctx.stroke();
            }

            // 中心：随低频脉动的核
            const coreRadius = base * (0.08 + energy * 0.16);
            const glow = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                Math.max(1, coreRadius * 2.4),
            );
            glow.addColorStop(0, withAlpha(colors.text, 0.5 + energy * 0.4));
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.globalAlpha = 1;
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, coreRadius * 2.4, 0, Math.PI * 2);
            ctx.fill();

            ctx.restore();
        },

        reset() {
            rotation = 0;
            lastTimestamp = 0;
        },
    };
}
