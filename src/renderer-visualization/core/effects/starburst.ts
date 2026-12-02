import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    createImpulseTracker,
    sampleSpectrumProfile,
    spectrumPeakColumn,
    spectrumPeakValue,
} from "./shared/pure.ts";
import {
    createStarfieldState,
    spawnShockwave,
    spawnStarBurst,
    starAlpha,
    updateStarfield,
    waveAlpha,
} from "./starburst/pure.ts";

/**
 * 星尘脉冲 —— 节拍一到，画面中心炸出一蓬星尘，
 * 同时有一圈冲击波荡开；星尘一边飞一边转，慢慢熄灭。
 *
 * 和别的效果的区别：
 * - `fireworks` 是向上窜的礼花，这里是**径向爆开**并且带涡旋；
 * - `particle` 是常驻的漂浮粒子，这里粒子只在节拍时爆发；
 * - 冲击波环是独立的一层，和粒子不同步 —— 环先荡开，粒子后到。
 */

/** 高频小星尘的注入间隔（秒） */
const SPARK_INTERVAL = 0.12;
/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createStarburstEffect(): IVisualizationEffect {
    const state = createStarfieldState();
    const tracker = createImpulseTracker({ zoomAmount: 0.1 });
    let lastTimestamp = 0;
    let sparkTimer = 0;
    /** 频谱剖面：爆发位置与色相由它决定 */
    let profile = new Float32Array(PROFILE_COLUMNS);

    return {
        id: "starburst",
        nameKey: "settings.visualization.effect.starburst",

        render(ctx, size, frame, colors) {
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
            }
            lastTimestamp = now;

            const { pulse } = tracker.update(frame.beat, frame.level, dt);

            // ── 频谱 ──
            // 星尘往哪儿炸，由当前最响的频段决定：
            // 低音重的歌在画面一侧炸开，高音重的歌换到另一侧，
            // 色相也跟着拧一点 —— 换一首曲子，炸开的方向就变了。
            const frequency = frame.frequency;
            if (frequency && frequency.length > 0) {
                if (profile.length !== PROFILE_COLUMNS) {
                    profile = new Float32Array(PROFILE_COLUMNS);
                }
                sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            }
            const peakColumn = spectrumPeakColumn(profile);
            const peakValue = spectrumPeakValue(profile);
            /** 峰值频段对应的方位角 */
            const peakAngle =
                peakColumn >= 0
                    ? (peakColumn / PROFILE_COLUMNS) * Math.PI * 2
                    : 0;
            /** 峰值频段对应的色相偏移 */
            const peakHue =
                peakColumn >= 0
                    ? (peakColumn / PROFILE_COLUMNS) * 120 - 60
                    : 0;

            const cx = size.width / 2;
            const cy = size.height / 2;
            const minSide = Math.min(size.width, size.height);

            // ── 节拍爆发 ──
            if (frame.beat > 0.06) {
                const energy = Math.min(1, frame.beat * 0.8 + pulse * 0.5);
                const angle = peakAngle + Math.random() * 0.6;
                const distance = (0.05 + peakValue * 0.2) * minSide;
                const bx = cx + Math.cos(angle) * distance;
                const by = cy + Math.sin(angle) * distance;
                spawnStarBurst(state, bx, by, energy, peakHue);
                spawnShockwave(state, bx, by, peakHue * 0.5);
            }

            // ── 高频碎星 ──
            sparkTimer -= dt;
            if (sparkTimer <= 0 && frame.level > 0.12) {
                sparkTimer = SPARK_INTERVAL;
                const angle = peakAngle + Math.random() * 0.9;
                const radius = (0.18 + peakValue * 0.34) * minSide;
                spawnStarBurst(
                    state,
                    cx + Math.cos(angle) * radius,
                    cy + Math.sin(angle) * radius,
                    0.12 + frame.level * 0.16,
                    peakHue,
                );
            }

            updateStarfield(state, dt);

            ctx.save();
            ctx.globalCompositeOperation = "lighter";

            // ── 冲击波环 ──
            for (const wave of state.waves) {
                const alpha = waveAlpha(wave);
                if (alpha < 0.01) {
                    continue;
                }
                const hue = shiftHue(colors.primary, wave.hueShift);
                ctx.beginPath();
                ctx.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
                ctx.strokeStyle = withHueAlpha(hue, alpha * 0.55);
                ctx.lineWidth = 1 + alpha * 4;
                ctx.stroke();
            }

            // ── 星尘 ──
            for (const star of state.stars) {
                const alpha = starAlpha(star);
                if (alpha < 0.02) {
                    continue;
                }
                const hue = shiftHue(colors.primary, star.hueShift);
                // 外层光晕
                ctx.beginPath();
                ctx.arc(star.x, star.y, star.size * 3.2, 0, Math.PI * 2);
                ctx.fillStyle = withHueAlpha(hue, alpha * 0.18);
                ctx.fill();
                // 亮核
                ctx.beginPath();
                ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
                ctx.fillStyle = withHueAlpha(hue, Math.min(1, alpha));
                ctx.fill();
            }

            ctx.restore();
        },

        reset() {
            state.stars.length = 0;
            state.waves.length = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
        },
    };
}
