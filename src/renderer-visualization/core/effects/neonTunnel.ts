import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    computeSpectrumBands,
    createImpulseTracker,
    sampleSpectrumProfile,
    spectrumPeakColumn,
    spectrumPeakValue,
} from "./shared/pure.ts";
import {
    createNeonState,
    createNeonStreaks,
    NEON_FEEDBACK_FADE,
    NEON_FEEDBACK_ROTATION,
    NEON_FEEDBACK_SCALE,
    NEON_MAX_Z,
    NEON_RING_COUNT,
    neonRingAlpha,
    neonRingRadius,
    neonRingWidth,
    neonRingZ,
    updateNeonState,
    updateNeonStreaks,
} from "./neonTunnel/pure.ts";

/**
 * 霓虹光隧 —— 参考 SoundSpectrum「G-Force」的反馈管线：
 * 画面不是每帧重画的，而是把上一帧**缩放 + 旋转**之后叠回来，
 * 于是光会朝着观众的方向不断涌来，越叠越亮，像钻进一条没有尽头的霓虹隧道。
 *
 * 和别的效果的区别：
 * - `tunnel` 是几何隧道（环朝观众冲来、环被频谱咬出锯齿），
 *   这里没有透视几何，靠的是**帧间反馈**；
 * - `scenery` / `wireframe` 画的是实体结构，这里是光；
 * - 反馈缓冲单独画在一张离屏画布上，合成时才叠到主画布 ——
 *   这样加色累积只发生在透明层里，浅色主题下也不会糊成一片白。
 */

/** 反馈缓冲的最大宽度（像素）：再大就只按比例缩，控住每帧开销 */
const MAX_BUFFER_WIDTH = 1280;
/** 一圈环的细分数 */
const RING_SEGMENTS = 40;
/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createNeonTunnelEffect(): IVisualizationEffect {
    const state = createNeonState();
    const streaks = createNeonStreaks();
    const tracker = createImpulseTracker({ zoomAmount: 0.12 });

    let lastTimestamp = 0;
    /** 频谱剖面：环的形状由它决定 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 反馈缓冲：前后两块乒乓使用 */
    let front: HTMLCanvasElement | null = null;
    let back: HTMLCanvasElement | null = null;
    let frontCtx: CanvasRenderingContext2D | null = null;
    let backCtx: CanvasRenderingContext2D | null = null;
    /** 缓冲相对 CSS 像素的缩放（缓冲不是满分辨率时用它换算） */
    let bufferScale = 1;

    /**
     * 准备反馈缓冲。
     *
     * 缓冲不需要满分辨率：光本来就是糊的，降一档分辨率肉眼几乎看不出，
     * 却能把每帧的全画布拷贝开销砍掉一大截。
     */
    const ensureBuffers = (width: number, height: number) => {
        const scale = Math.min(1, MAX_BUFFER_WIDTH / Math.max(1, width));
        const bufferWidth = Math.max(1, Math.round(width * scale));
        const bufferHeight = Math.max(1, Math.round(height * scale));
        if (
            !front ||
            !back ||
            front.width !== bufferWidth ||
            front.height !== bufferHeight
        ) {
            front = document.createElement("canvas");
            back = document.createElement("canvas");
            front.width = bufferWidth;
            front.height = bufferHeight;
            back.width = bufferWidth;
            back.height = bufferHeight;
            frontCtx = front.getContext("2d");
            backCtx = back.getContext("2d");
            bufferScale = scale;
        }
    };

    return {
        id: "neonTunnel",
        nameKey: "settings.visualization.effect.neonTunnel",

        init(_ctx, size) {
            ensureBuffers(size.width, size.height);
        },

        render(ctx, size, frame, colors) {
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
            }
            lastTimestamp = now;

            ensureBuffers(size.width, size.height);
            if (!front || !back || !frontCtx || !backCtx) {
                return;
            }

            const { pulse, flash } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            // ── 频谱 ──
            // 环的形状由频谱决定：哪个频段响，环在那个方向上就鼓出去。
            // 没有这一步，这���效果就只看音量与鼓点 —— 换成什么曲子，
            // 光隧的形状都一样。
            const frequency = frame.frequency;
            if (frequency && frequency.length > 0) {
                if (profile.length !== PROFILE_COLUMNS) {
                    profile = new Float32Array(PROFILE_COLUMNS);
                }
                sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            }
            const bands = computeSpectrumBands(profile);
            const peakValue = spectrumPeakValue(profile);
            const peakColumn = spectrumPeakColumn(profile);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const maxRadius = Math.hypot(size.width, size.height) * 0.62;

            // 推进速度：低频越猛冲得越快，节拍再踩一脚。
            // 下限压到接近零 —— 没有声音时隧道几乎停住。
            const speed = 0.35 + frame.level * 8 + pulse * 12 + bands.low * 7;
            updateNeonState(state, dt, speed);
            updateNeonStreaks(streaks, dt, speed);

            // 反馈的缩放与旋转也由音乐决定：
            // 安静时光几乎不往前涌，音乐起来才冲进深处。
            const feedbackScale =
                NEON_FEEDBACK_SCALE + frame.level * 0.018 + pulse * 0.012;
            const feedbackRotation =
                NEON_FEEDBACK_ROTATION * (0.2 + frame.level * 0.9) + pulse * 0.2;

            // ── 1. 上一帧的反馈淡出（削透明度，不刷底色） ──
            frontCtx.globalCompositeOperation = "destination-out";
            frontCtx.fillStyle = `rgba(0, 0, 0, ${NEON_FEEDBACK_FADE})`;
            frontCtx.fillRect(0, 0, front.width, front.height);

            // ── 2. 把淡过的反馈缩放旋转后叠到新缓冲 ──
            backCtx.globalCompositeOperation = "source-over";
            backCtx.setTransform(1, 0, 0, 1, 0, 0);
            backCtx.clearRect(0, 0, back.width, back.height);
            backCtx.save();
            backCtx.translate(back.width / 2, back.height / 2);
            backCtx.rotate(feedbackRotation * dt);
            backCtx.scale(feedbackScale, feedbackScale);
            backCtx.drawImage(
                front,
                -back.width / 2,
                -back.height / 2,
                back.width,
                back.height,
            );
            backCtx.restore();

            // ── 3. 画新的几何（加色只在透明缓冲里发生） ──
            backCtx.globalCompositeOperation = "lighter";
            backCtx.setTransform(bufferScale, 0, 0, bufferScale, 0, 0);

            // 环
            //
            // 每一圈的形状都被频谱咬出锯齿：角度 → 频段，
            // 该频段越响，环在那个方向上鼓得越出去。
            const bite = 0.2 + bands.low * 0.55 + peakValue * 0.25;
            for (let i = 0; i < NEON_RING_COUNT; i++) {
                const zOffset = (i / NEON_RING_COUNT) * NEON_MAX_Z;
                const z = neonRingZ(state.phase, zOffset);
                const radius = neonRingRadius(z);
                if (radius > maxRadius * 1.3) {
                    continue;
                }
                const alpha =
                    neonRingAlpha(z) * (0.25 + frame.level * 0.75 + pulse * 0.3);
                if (alpha < 0.01) {
                    continue;
                }
                // 色相：越靠外越偏冷，峰值频段再额外拧一点
                const hue = shiftHue(
                    colors.primary,
                    (z / NEON_MAX_Z) * 220 +
                        (peakColumn >= 0 ? (peakColumn / PROFILE_COLUMNS) * 50 - 25 : 0),
                );

                backCtx.beginPath();
                for (let s = 0; s <= RING_SEGMENTS; s++) {
                    const angle = (s / RING_SEGMENTS) * Math.PI * 2;
                    const wobble =
                        1 +
                        0.035 * Math.sin(3 * angle + state.phase * 1.6 + i * 0.4) +
                        0.022 * Math.sin(5 * angle - state.phase * 1.1);
                    // 该角度对应的频段能量
                    const column = Math.min(
                        profile.length - 1,
                        Math.floor((s / RING_SEGMENTS) * profile.length),
                    );
                    const shape = 1 + profile[column] * bite;
                    const r = radius * wobble * shape;
                    const px = cx + Math.cos(angle) * r;
                    const py = cy + Math.sin(angle) * r * 0.92;
                    if (s === 0) {
                        backCtx.moveTo(px, py);
                    } else {
                        backCtx.lineTo(px, py);
                    }
                }
                backCtx.closePath();
                backCtx.strokeStyle = withHueAlpha(hue, alpha);
                backCtx.lineWidth = neonRingWidth(z);
                backCtx.stroke();
            }

            // 速度线
            for (const streak of streaks) {
                const z = neonRingZ(state.phase, streak.zOffset);
                const r0 = neonRingRadius(z);
                const r1 = r0 * (1.06 + frame.level * 0.4);
                if (r1 > maxRadius) {
                    continue;
                }
                const alpha = neonRingAlpha(z) * 0.8;
                if (alpha < 0.01) {
                    continue;
                }
                const hue = shiftHue(
                    colors.primary,
                    (z / NEON_MAX_Z) * 220 + 30,
                );
                backCtx.strokeStyle = withHueAlpha(hue, alpha);
                backCtx.lineWidth = 1.1;
                backCtx.beginPath();
                backCtx.moveTo(
                    cx + Math.cos(streak.angle) * r0,
                    cy + Math.sin(streak.angle) * r0 * 0.92,
                );
                backCtx.lineTo(
                    cx + Math.cos(streak.angle) * r1,
                    cy + Math.sin(streak.angle) * r1 * 0.92,
                );
                backCtx.stroke();
            }

            // 中心强光
            const glowRadius = 40 + frame.level * 80 + pulse * 60;
            const gradient = backCtx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                glowRadius,
            );
            gradient.addColorStop(
                0,
                withHueAlpha(
                    shiftHue(colors.primary, 30),
                    0.45 + flash * 0.4,
                ),
            );
            gradient.addColorStop(
                0.35,
                withHueAlpha(colors.primary, 0.18 + flash * 0.2),
            );
            gradient.addColorStop(1, withHueAlpha(colors.primary, 0));
            backCtx.fillStyle = gradient;
            backCtx.beginPath();
            backCtx.arc(cx, cy, glowRadius, 0, Math.PI * 2);
            backCtx.fill();

            // ── 4. 合成到主画布 ──
            // 缓冲里是「纯发光层」，用普通叠加贴上去：
            // 加色只发生在缓冲内部，主题底色不会被推爆。
            ctx.save();
            ctx.globalCompositeOperation = "source-over";
            ctx.drawImage(back, 0, 0, size.width, size.height);
            ctx.restore();

            // ── 5. 乒乓：这一帧的结果变成下一帧的反馈源 ──
            const swap = front;
            front = back;
            back = swap;
            const swapCtx = frontCtx;
            frontCtx = backCtx;
            backCtx = swapCtx;
        },

        reset() {
            state.phase = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
            if (frontCtx && backCtx && front && back) {
                frontCtx.clearRect(0, 0, front.width, front.height);
                backCtx.clearRect(0, 0, back.width, back.height);
            }
            lastTimestamp = 0;
        },
    };
}
