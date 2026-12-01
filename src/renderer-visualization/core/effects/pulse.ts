import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    createImpulseTracker,
    computeSpectrumBands,
    sampleSpectrumProfile,
} from "./shared/pure.ts";
import {
    collectActiveRings,
    createRingPool,
    ringsPerBeat,
    spawnRing,
    updateRingPool,
} from "./pulse/pure.ts";

/**
 * 脉冲冲击 —— 一圈圈光环从画面中心炸开。
 *
 * 节拍一来就甩出几个环，环一边扩散一边变淡，配合残影（trail）
 * 留下「余韵」；同时画面整体推近一下、闪一下 ——
 * 冲击要同时作用在亮度、尺度、位置三个维度上，光变亮是不够的。
 */

/** 环池容量 */
const RING_CAPACITY = 28;
/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createPulseEffect(): IVisualizationEffect {
    const pool = createRingPool(RING_CAPACITY);
    const impulse = createImpulseTracker();
    let profile = new Float32Array(PROFILE_COLUMNS);
    let lastTimestamp = 0;
    /** 上一次的节拍，用来判断「新的节拍来了」 */
    let lastBeat = 0;

    return {
        id: "pulse",
        nameKey: "settings.visualization.effect.pulse",
        // 残影：环扩散出去之后会留下淡淡的尾巴
        // （trail 是每帧擦除的比例，越小余韵越长）
        trail: 0.07,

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

            // 先采样再分段：反过来会读到上一帧的频谱，环的速度就慢半拍
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const bands = computeSpectrumBands(profile);

            // ── 新的节拍 → 甩环 ──
            if (frame.beat > lastBeat + 0.08) {
                const count = ringsPerBeat(frame.beat);
                for (let i = 0; i < count; i++) {
                    spawnRing(pool, {
                        radius: 6,
                        // 低频越猛，环冲得越快
                        speed:
                            220 +
                            bands.low * 620 +
                            frame.beat * 260 +
                            (i === 0 ? 60 : 0),
                        alpha: Math.min(1, 0.55 + frame.beat * 0.6),
                        width: 2 + bands.low * 7 + frame.beat * 3,
                        hueShift: -bands.high * 40,
                    });
                }
            }
            lastBeat = frame.beat;

            updateRingPool(pool, dt);

            // ── 画 ──
            const cx = size.width / 2;
            const cy = size.height / 2;
            const base = Math.min(size.width, size.height);

            // 节拍时画面整体推近（冲击的「尺度」维度）
            const zoom = state.zoom;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(zoom, zoom);
            ctx.translate(-cx, -cy);

            const rings = collectActiveRings(pool);
            for (const ring of rings) {
                const progress = Math.min(1, ring.radius / (base * 1.6));
                const alpha = Math.max(0, Math.min(1, ring.alpha));

                // 外圈：宽而淡的辉光
                ctx.beginPath();
                ctx.arc(cx, cy, ring.radius, 0, Math.PI * 2);
                ctx.strokeStyle = shiftHue(
                    colors.primary,
                    ring.hueShift - progress * 25,
                );
                ctx.globalAlpha = alpha * 0.18;
                ctx.lineWidth = ring.width * 3.2;
                ctx.stroke();

                // 内圈：细而亮的光环
                ctx.beginPath();
                ctx.arc(cx, cy, ring.radius, 0, Math.PI * 2);
                ctx.strokeStyle = shiftHue(
                    colors.primary,
                    ring.hueShift + 10,
                );
                ctx.globalAlpha = alpha;
                ctx.lineWidth = Math.max(1, ring.width * 0.7);
                ctx.stroke();
            }
            ctx.restore();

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
                    base * 0.9,
                );
                gradient.addColorStop(
                    0,
                    withAlpha(colors.text, state.flash * 0.35),
                );
                gradient.addColorStop(
                    0.4,
                    withAlpha(colors.primary, state.flash * 0.16),
                );
                gradient.addColorStop(1, withAlpha(colors.primary, 0));
                ctx.fillStyle = gradient;
                ctx.fillRect(0, 0, size.width, size.height);
                ctx.restore();
            }
        },

        reset() {
            pool.rings.forEach((ring) => {
                ring.active = false;
                ring.alpha = 0;
            });
            pool.cursor = 0;
            lastTimestamp = 0;
            lastBeat = 0;
        },
    };
}
