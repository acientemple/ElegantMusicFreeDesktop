import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withHueAlpha } from "../color.ts";
import {
    buildRays,
    computeRayDrive,
    resolveRayCore,
    resolveRayTransform,
    type IRayGeometry,
} from "./rays/pure.ts";
import { createImpulseTracker, sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 光芒四射 —— 参考 SoundSpectrum「Sunburst」的视觉语言：
 * 从画面中心炸出一束束光线，长短粗细跟着频谱走，
 * 像探照灯或者正午的太阳光芒。
 *
 * 和别的效果的区别：
 * - `bars` / `spectrum` 是平铺的柱子和格子，这里是**从中心放射**；
 * - `particle` / `fireworks` 是散落的点，这里有明确的**中心**和方向；
 * - 冲击不只改透明度：光线整体暴涨、中心核闪白、画面推近、抖动让光芒散开。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;
/** 光线数量：48~72 之间比较自然 */
const RAY_COUNT = 60;
/** 色相分组：几组共用一条径向渐变，省下每帧的渐变开销 */
const HUE_GROUPS = 3;

export function createRaysEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 冲击追踪器：节拍 → 光芒暴涨 + 核心闪白 + 推近 + 抖动 */
    const tracker = createImpulseTracker({ zoomAmount: 0.16 });
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的光线几何 */
    let rays: IRayGeometry = buildRays({
        count: RAY_COUNT,
        centerX: 0,
        centerY: 0,
        innerRadius: 0,
        maxLength: 0,
        profile,
        time: 0,
        pulse: 0,
        shake: 0,
        wobble: 0,
    });

    return {
        id: "rays",
        nameKey: "settings.visualization.effect.rays",
        // 残影：光芒扫过之后留一点余晖
        trail: 0.04,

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

            // ── 冲击：亮度 / 尺度 / 位置三个维度 ──
            const { pulse, flash, shake, zoom } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            // ── 频谱 ──
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            const drive = computeRayDrive(profile);

            const transform = resolveRayTransform(
                size.width,
                size.height,
                shake,
                zoom,
                time,
            );

            // 画面中心（抖动把中心推得偏一点）
            const centerX = size.width / 2 + transform.offsetX;
            const centerY = size.height / 2 + transform.offsetY;
            const minSize = Math.min(size.width, size.height);
            const maxLength = Math.hypot(size.width, size.height) * 0.62;
            const innerRadius = minSize * 0.04;
            const baseCore = minSize * 0.07;

            // 低频 → 整体亮度；节拍 → 光芒暴涨
            const brightness = Math.min(
                1,
                0.34 + drive.brightness * 0.5 + pulse * 0.45 + flash * 0.3,
            );

            rays = buildRays({
                count: RAY_COUNT,
                centerX,
                centerY,
                innerRadius,
                maxLength,
                profile,
                time,
                pulse,
                shake,
                // 摆动幅度随时间缓慢变化，别让光芒抖得像坏了
                wobble: 0.05 + drive.thickness * 0.06,
            });

            ctx.save();
            // 尺度：围绕中心推近
            ctx.translate(centerX, centerY);
            ctx.scale(transform.scale, transform.scale);
            ctx.translate(-centerX, -centerY);

            // 叠加混合：光芒重叠处更亮
            ctx.globalCompositeOperation = "lighter";
            ctx.lineCap = "round";

            // ── 光锥：一大团从中心洇开的辉光 ──
            const halo = ctx.createRadialGradient(
                centerX,
                centerY,
                0,
                centerX,
                centerY,
                Math.max(1, maxLength * 0.55),
            );
            halo.addColorStop(
                0,
                withHueAlpha(colors.primary, 0.18 * brightness),
            );
            halo.addColorStop(0.5, withHueAlpha(colors.primary, 0.06 * brightness));
            halo.addColorStop(1, withHueAlpha(colors.primary, 0));
            ctx.fillStyle = halo;
            ctx.fillRect(0, 0, size.width, size.height);

            // ── 光线 ──
            // 每组共用一条径向渐变：靠近核心亮，末端淡出
            for (let group = 0; group < HUE_GROUPS; group++) {
                const color = shiftHue(
                    colors.primary,
                    (group - (HUE_GROUPS - 1) / 2) * 26,
                );
                const gradient = ctx.createRadialGradient(
                    centerX,
                    centerY,
                    0,
                    centerX,
                    centerY,
                    Math.max(1, maxLength),
                );
                gradient.addColorStop(0, withHueAlpha(color, 0.9 * brightness));
                gradient.addColorStop(0.3, withHueAlpha(color, 0.45 * brightness));
                gradient.addColorStop(0.75, withHueAlpha(color, 0.12 * brightness));
                gradient.addColorStop(1, withHueAlpha(color, 0));

                ctx.strokeStyle = gradient;
                for (let i = group; i < rays.count; i += HUE_GROUPS) {
                    // 高频 → 线条更毛更粗
                    ctx.lineWidth = rays.widths[i] * (0.6 + drive.thickness * 0.8);
                    ctx.beginPath();
                    ctx.moveTo(rays.bases[i * 2], rays.bases[i * 2 + 1]);
                    ctx.lineTo(rays.tips[i * 2], rays.tips[i * 2 + 1]);
                    ctx.stroke();
                }
            }

            // ── 中心亮核：节拍暴涨、爆闪时闪白 ──
            const coreRadius = Math.max(1, resolveRayCore(baseCore, pulse, flash));
            const core = ctx.createRadialGradient(
                centerX,
                centerY,
                0,
                centerX,
                centerY,
                coreRadius,
            );
            core.addColorStop(
                0,
                withHueAlpha(colors.text, Math.min(1, 0.35 + flash * 0.6)),
            );
            core.addColorStop(
                0.35,
                withHueAlpha(colors.primary, 0.6 * brightness),
            );
            core.addColorStop(1, withHueAlpha(colors.primary, 0));
            ctx.fillStyle = core;
            ctx.beginPath();
            ctx.arc(centerX, centerY, coreRadius, 0, Math.PI * 2);
            ctx.fill();

            // ── 冲击环：节拍时从核心炸出一圈光环 ──
            if (pulse > 0.02) {
                ctx.strokeStyle = withHueAlpha(colors.text, pulse * 0.45);
                ctx.lineWidth = 1 + pulse * 3;
                ctx.beginPath();
                ctx.arc(
                    centerX,
                    centerY,
                    baseCore * (1 + pulse * 3.4),
                    0,
                    Math.PI * 2,
                );
                ctx.stroke();
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
            rays = buildRays({
                count: RAY_COUNT,
                centerX: 0,
                centerY: 0,
                innerRadius: 0,
                maxLength: 0,
                profile,
                time: 0,
                pulse: 0,
                shake: 0,
                wobble: 0,
            });
        },
    };
}
