import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    orbitNodeBrightness,
    orbitNodeOffset,
    orbitRingCount,
    orbitRingRadius,
    orbitRotationPerSecond,
    ORBIT_NODES,
} from "./orbitRings/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 轨道环带 —— 几圈被音乐捏出起伏的轨道。
 *
 * 每圈上排着一串节点：
 * - **转速由 BPM 决定** —— 音乐有多少拍，环就转多少圈，肉眼能对上节奏；
 * - **节点沿轨道的偏移由频谱决定** —— 某个方向上的频率有多响，
 *   那里的节点就往外拱出去，轨道于是被音乐捏出起伏。
 *
 * 这是全项目少数用到 `frame.bpm` 的效果：别的效果最多做到
 * 「跟着鼓点跳」，它能跟着**整首曲子的速度**转。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;

export function createOrbitRingsEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 累计旋转角 */
    let rotation = 0;
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;

    return {
        id: "orbitRings",
        nameKey: "settings.visualization.effect.orbitRings",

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

            // ── 转速跟着 BPM 走 ──
            rotation += orbitRotationPerSecond(frame.bpm) * dt;

            let energy = 0;
            for (let i = 0; i < profile.length; i++) {
                if (profile[i] > energy) {
                    energy = profile[i];
                }
            }
            const rings = orbitRingCount(energy);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const base = Math.min(size.width, size.height) * 0.42;

            ctx.save();
            ctx.lineCap = "round";

            for (let ring = 0; ring < rings; ring++) {
                const radius = orbitRingRadius(ring, rings, base);
                const hue = ring * 18 - 20;

                // 轨道本体：淡淡的一圈
                ctx.strokeStyle = withAlpha(shiftHue(colors.primary, hue), 0.28);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                ctx.stroke();

                // 节点：位置被频谱推得忽高忽低
                for (let node = 0; node < ORBIT_NODES; node++) {
                    const t = node / ORBIT_NODES;
                    const angle = rotation * (ring % 2 === 0 ? 1 : -1) + t * Math.PI * 2;
                    const offset = orbitNodeOffset(profile, angle, ORBIT_NODES);
                    const nodeRadius = radius * (1 + offset * 0.22);
                    const x = cx + Math.cos(angle) * nodeRadius;
                    const y = cy + Math.sin(angle) * nodeRadius;
                    const brightness = orbitNodeBrightness(
                        profile,
                        angle,
                        ORBIT_NODES,
                    );

                    if (brightness <= 0.04) {
                        continue;
                    }
                    const dotSize = 1.2 + brightness * 3.2;
                    ctx.fillStyle = withAlpha(
                        brightness > 0.6 ? colors.text : shiftHue(colors.primary, hue),
                        Math.min(1, 0.25 + brightness * 0.7),
                    );
                    ctx.beginPath();
                    ctx.arc(x, y, dotSize, 0, Math.PI * 2);
                    ctx.fill();

                    // 亮节点的辉光
                    if (brightness > 0.55) {
                        ctx.fillStyle = withAlpha(colors.primary, brightness * 0.16);
                        ctx.beginPath();
                        ctx.arc(x, y, dotSize * 3.2, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }

            // 中心核：低频越多越亮
            const coreRadius = base * (0.05 + energy * 0.12);
            const glow = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                Math.max(1, coreRadius * 3),
            );
            glow.addColorStop(0, withAlpha(colors.text, 0.55));
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, coreRadius * 3, 0, Math.PI * 2);
            ctx.fill();

            ctx.restore();
        },

        reset() {
            rotation = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
        },
    };
}
