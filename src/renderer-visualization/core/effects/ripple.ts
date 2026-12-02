import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    computeSpectrumBands,
    createImpulseTracker,
    sampleSpectrumProfile,
    spectrumPeakColumn,
} from "./shared/pure.ts";
import {
    addRippleSource,
    advanceRippleState,
    createRippleState,
    RIPPLE_LIFETIME,
    RIPPLE_RING_COUNT,
    RIPPLE_SEGMENTS,
    rippleRingAlpha,
    rippleRingRadius,
    rippleRingWidth,
    rippleWobble,
} from "./ripple/pure.ts";

/**
 * 水波荡漾 —— 参考 Windows Media Player 的水波：
 * 声音落下的位置荡开一圈圈涟漪，层层向外扩散，
 * 层层淡出，像往静水里扔了一颗石子。
 *
 * 和别的效果的区别：
 * - `fluid` / `aurora` 是连续流动的场，这里是**离散的一次次扩散**；
 * - `pulse` 是从中心炸开的同心圆，这里的波源**散落在画面各处**，
 *   谁在响谁那里就荡开；
 * - 用普通叠加而不是加色混合 —— 涟漪会互相交叠，
 *   加色混合在浅色主题下会一路叠到纯白。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;
/** 中频波源的注入间隔（秒） */
const SEED_INTERVAL = 0.34;
/** 高频小波源的注入间隔（秒） */
const SPARK_INTERVAL = 0.18;
/**
 * 中频能量低于这个值就不注入新波源。
 *
 * 这是「音乐停了画面也停」的关键闸门：安静段落里没有新的石子落水，
 * 水面自然就静下来了 —— 涟漪只剩最后几圈余波，然后归于平静。
 */
const MID_GATE = 0.04;

export function createRippleEffect(): IVisualizationEffect {
    const state = createRippleState();
    const tracker = createImpulseTracker({ zoomAmount: 0.05 });
    let profile = new Float32Array(PROFILE_COLUMNS);
    let time = 0;
    let lastTimestamp = 0;
    /** 中频波源的注入计时 */
    let seedTimer = 0;
    /** 高频小波源的注入计时 */
    let sparkTimer = 0;

    return {
        id: "ripple",
        nameKey: "settings.visualization.effect.ripple",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            // ── 时间推进 ──
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
                time += dt;
            }
            lastTimestamp = now;

            const { pulse } = tracker.update(frame.beat, frame.level, dt);

            // ── 频谱 ──
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const bands = computeSpectrumBands(profile);

            // ── 波源注入 ──
            //
            // 三个原则：
            // 1) **有声音才荡**：能量不够就不注入，安静段落画面自然静下来；
            // 2) **谁在响谁那里荡**：波源的横向位置跟着当前最响的频段走，
            //    低频重的歌在左边荡开、高频重的歌在右边荡开；
            // 3) **响得越猛荡得越快**：低频决定扩散速度，高频决定边缘的毛躁程度。
            const peakColumn = spectrumPeakColumn(profile);
            const peakX =
                peakColumn >= 0
                    ? ((peakColumn + 0.5) / PROFILE_COLUMNS) * size.width
                    : size.width * 0.5;

            // 中频：能量够强才荡，且荡得越密
            seedTimer -= dt;
            if (seedTimer <= 0 && bands.mid > MID_GATE) {
                seedTimer = SEED_INTERVAL / (0.45 + bands.mid * 1.9);
                addRippleSource(
                    state,
                    peakX,
                    size.height * (0.2 + Math.random() * 0.6),
                    time,
                    0.1 + bands.mid * 1.45,
                    Math.random() * 46 - 23,
                    0.7 + bands.low * 0.9,
                    0.5 + bands.high * 1.6,
                );
            }

            // 节拍：在画面中心砸一个最强的波源
            if (frame.beat > 0.05) {
                addRippleSource(
                    state,
                    size.width / 2 + (Math.random() * 70 - 35),
                    size.height / 2 + (Math.random() * 70 - 35),
                    time,
                    0.6 + bands.low * 1.35 + pulse * 0.4,
                    Math.random() * 24 - 12,
                    0.75 + bands.low * 0.85,
                    0.45 + bands.high * 1.2,
                );
            }

            // 高频：细碎的小涟漪
            sparkTimer -= dt;
            if (sparkTimer <= 0 && bands.high > 0.14) {
                sparkTimer = SPARK_INTERVAL;
                addRippleSource(
                    state,
                    peakX,
                    size.height * (0.15 + Math.random() * 0.7),
                    time,
                    0.14 + bands.high * 0.6,
                    Math.random() * 60 - 30,
                    0.85 + bands.high * 0.5,
                    0.7 + bands.high * 1.4,
                );
            }

            advanceRippleState(state, time);

            // ── 画 ──
            // 普通叠加：涟漪会互相交叠，加色混合在浅色主题下会叠成一片白。
            ctx.save();
            ctx.globalCompositeOperation = "source-over";

            for (const src of state.sources) {
                const age = time - src.t0;
                if (age > RIPPLE_LIFETIME) {
                    continue;
                }
                const hue = shiftHue(colors.primary, src.hueShift);

                for (let k = 0; k < RIPPLE_RING_COUNT; k++) {
                    const radius = rippleRingRadius(age, k, src.speed);
                    if (radius < 6) {
                        continue;
                    }
                    const alpha = rippleRingAlpha(age, k, src.amp);
                    if (alpha < 0.004) {
                        continue;
                    }
                    const width = rippleRingWidth(k);

                    ctx.beginPath();
                    for (let i = 0; i <= RIPPLE_SEGMENTS; i++) {
                        const angle = (i / RIPPLE_SEGMENTS) * Math.PI * 2;
                        const rr =
                            radius *
                            rippleWobble(angle, age, k, src.roughness);
                        const px = src.x + Math.cos(angle) * rr;
                        const py = src.y + Math.sin(angle) * rr * 0.93;
                        if (i === 0) {
                            ctx.moveTo(px, py);
                        } else {
                            ctx.lineTo(px, py);
                        }
                    }
                    ctx.closePath();

                    // 宽而淡的一层当辉光，窄而亮的一层当水脊
                    ctx.strokeStyle = withHueAlpha(hue, alpha * 0.3);
                    ctx.lineWidth = width * 3.8;
                    ctx.stroke();

                    ctx.strokeStyle = withHueAlpha(hue, alpha);
                    ctx.lineWidth = width;
                    ctx.stroke();
                }

                // 波源中心的柔光：石子入水的那一刻
                const glowRadius = 110;
                const fade = Math.max(0, 1 - age / RIPPLE_LIFETIME);
                const gradient = ctx.createRadialGradient(
                    src.x,
                    src.y,
                    0,
                    src.x,
                    src.y,
                    glowRadius,
                );
                gradient.addColorStop(
                    0,
                    withHueAlpha(hue, 0.2 * src.amp * fade),
                );
                gradient.addColorStop(1, withHueAlpha(hue, 0));
                ctx.fillStyle = gradient;
                ctx.beginPath();
                ctx.arc(src.x, src.y, glowRadius, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.restore();
        },

        reset() {
            state.sources.length = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
            time = 0;
            lastTimestamp = 0;
            seedTimer = 0;
            sparkTimer = 0;
        },
    };
}
