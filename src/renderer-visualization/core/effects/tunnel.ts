import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    computeSpectrumBands,
    createImpulseTracker,
    sampleSpectrumProfile,
} from "./shared/pure.ts";
import {
    buildTunnelRing,
    createTunnel,
    projectTunnelRing,
    tunnelDepthFactor,
    updateTunnel,
    TUNNEL_SEGMENTS,
} from "./tunnel/pure.ts";

/**
 * 穿梭隧道 —— 一圈圈被频谱咬出锯齿的环朝观众冲来。
 *
 * 环的每个方向对应一个频段，响的地方就鼓出去；节拍一来推进速度骤增、
 * 镜头推近，画面像被猛踹一脚。
 */

/** 环的数量 */
const RING_COUNT = 26;
/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createTunnelEffect(): IVisualizationEffect {
    const tunnel = createTunnel(RING_COUNT);
    const impulse = createImpulseTracker();
    let profile = new Float32Array(PROFILE_COLUMNS);
    let lastTimestamp = 0;

    return {
        id: "tunnel",
        nameKey: "settings.visualization.effect.tunnel",
        // 残影：环冲过去之后留下速度感
        trail: 0.05,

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

            const state = impulse.update(frame.beat, frame.level, dt);

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const bands = computeSpectrumBands(profile);

            // ── 推进速度：低频越猛冲得越快，节拍再踩一脚 ──
            const baseSpeed = 110 + bands.low * 260 + bands.mid * 90;
            const speed = baseSpeed * (1 + state.pulse * 1.6);
            updateTunnel(tunnel, dt, speed);

            // ── 画 ──
            const cx = size.width / 2;
            const cy = size.height / 2;
            const baseRadius = Math.min(size.width, size.height) * 0.36;

            // 节拍时整条隧道朝观众压过来（冲击的「尺度」维度）
            const zoom = state.zoom;
            // 节拍时画面轻微抖动（冲击的「位置」维度）
            const shakeOffset = state.shake * 6;

            const ordered = [...tunnel.rings].sort((a, b) => b.z - a.z);

            for (const ring of ordered) {
                const depth = tunnelDepthFactor(ring.z);
                // 远的淡、近的亮
                const near = 1 - depth;
                const alpha = 0.12 + near * 0.85;

                const radii = buildTunnelRing(
                    profile,
                    baseRadius * (0.7 + near * 0.55),
                    TUNNEL_SEGMENTS,
                );
                const points = projectTunnelRing(
                    radii,
                    ring.z,
                    zoom,
                    cx + (Math.random() - 0.5) * shakeOffset,
                    cy + (Math.random() - 0.5) * shakeOffset,
                );

                ctx.beginPath();
                ctx.moveTo(points[0], points[1]);
                for (let i = 1; i < points.length / 2; i++) {
                    ctx.lineTo(points[i * 2], points[i * 2 + 1]);
                }
                ctx.closePath();

                ctx.globalAlpha = alpha;
                ctx.strokeStyle = shiftHue(
                    colors.primary,
                    -depth * 45,
                );
                ctx.lineWidth = 0.6 + near * 2.4;
                ctx.stroke();
            }
            ctx.globalAlpha = 1;

            // ── 爆闪 ──
            if (state.flash > 0.01) {
                ctx.save();
                ctx.globalCompositeOperation = "lighter";
                const gradient = ctx.createRadialGradient(
                    cx,
                    cy,
                    0,
                    cx,
                    cy,
                    Math.max(size.width, size.height) * 0.6,
                );
                gradient.addColorStop(
                    0,
                    withAlpha(colors.primary, state.flash * 0.22),
                );
                gradient.addColorStop(1, withAlpha(colors.primary, 0));
                ctx.fillStyle = gradient;
                ctx.fillRect(0, 0, size.width, size.height);
                ctx.restore();
            }
        },

        reset() {
            const fresh = createTunnel(RING_COUNT);
            tunnel.rings = fresh.rings;
            tunnel.travel = 0;
            lastTimestamp = 0;
        },
    };
}
