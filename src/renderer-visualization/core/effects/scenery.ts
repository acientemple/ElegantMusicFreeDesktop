import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    buildIcosphere,
    buildParticleField,
    deformIcosphere,
    faceNormal,
    isFrontFacing,
    projectScene,
    rotateParticles,
    sortFacesByDepth,
    type IParticleField,
    type ISceneCamera,
    type ISceneMesh,
} from "./scenery/pure.ts";
import { sampleSpectrumProfile, spectrumPeakValue } from "./shared/pure.ts";

/**
 * 立体场景 —— 参考 SoundSpectrum「G-Force」的视觉语言：
 * 空间里一个随音乐鼓胀变形的旋转多面体，外面裹着一圈涡旋粒子。
 *
 * 几何计算全在 `scenery/pure.ts`（零依赖、可单测），
 * 这里只负责喂数据 + 画画。
 */

/** 频谱剖面的列数（方位角方向的采样数） */
const PROFILE_COLUMNS = 64;
/** 粒子数 */
const PARTICLE_COUNT = 120;
/** 粒子场随机种子：固定下来，每次运行分布一致 */
const PARTICLE_SEED = 20261202;
/** 相机焦距 */
const FOCAL = 3.2;
/** 光照方向：从左上前方打过来（视空间，单位化） */
const LIGHT = { x: -0.42, y: 0.56, z: -0.71 };

export function createSceneryEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 节拍脉冲的衰减量 */
    let pulse = 0;
    /** 自转角 */
    let yaw = 0;
    /** 多面体 */
    const mesh: ISceneMesh = buildIcosphere(1);
    /** 粒子场 */
    const field: IParticleField = buildParticleField(PARTICLE_COUNT, PARTICLE_SEED);
    /** 粒子旋转后的位置缓冲 */
    let particlePositions = new Float32Array(PARTICLE_COUNT * 3);
    /** 频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /**
     * 粒子自转用的「音乐时间」。
     *
     * 粒子按这个时间绕 Y 轴转，而这个时间的推进速度由音乐能量决定 ——
     * 安静时粒子几乎悬停，音乐起来才被卷着跑。
     * 直接用真实时间的话，粒子场就成了一个与音乐无关的自转木马。
     */
    let spinTime = 0;

    return {
        id: "scenery",
        nameKey: "settings.visualization.effect.scenery",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            // ── 时间与节拍 ──
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
                time += dt;
            }
            lastTimestamp = now;

            if (frame.beat > pulse) {
                pulse = frame.beat;
            }
            pulse *= 0.9;

            // ── 频谱剖面 ──
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            // 中频能量：决定自转快慢
            let midSum = 0;
            const midStart = Math.floor(PROFILE_COLUMNS * 0.2);
            const midEnd = Math.floor(PROFILE_COLUMNS * 0.7);
            for (let i = midStart; i < midEnd; i++) {
                midSum += profile[i];
            }
            const midEnergy =
                midEnd > midStart ? midSum / (midEnd - midStart) : 0;
            // 整体能量：决定粒子被卷动的速度
            const peakEnergy = spectrumPeakValue(profile);

            // ── 形变与相机 ──
            deformIcosphere(mesh, profile, time, pulse);

            // 自转速度由中频能量决定：安静时几乎停住，音乐起来才转得起来。
            yaw += (0.03 + midEnergy * 1.3) * dt;
            // 相机俯仰的摆幅同样由能量决定
            const pitch = (0.05 + midEnergy * 0.95) * Math.sin(time * 0.3);
            const radius = Math.min(size.width, size.height) * 0.28;

            // 粒子自转的推进速度跟着整体能量走
            spinTime += dt * (0.06 + peakEnergy * 1.15);

            const camera: ISceneCamera = {
                yaw,
                pitch,
                focal: FOCAL,
                radius,
                centerX: size.width / 2,
                centerY: size.height / 2,
            };

            // ── 背景辉光 ──
            const glowRadius = Math.min(size.width, size.height) * (
                0.42 +
                profile[0] * 0.22 +
                pulse * 0.12
            );
            const glow = ctx.createRadialGradient(
                camera.centerX,
                camera.centerY,
                0,
                camera.centerX,
                camera.centerY,
                Math.max(1, glowRadius),
            );
            glow.addColorStop(
                0,
                withAlpha(
                    colors.primary,
                    0.16 + pulse * 0.12 + frame.level * 0.06,
                ),
            );
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.fillStyle = glow;
            ctx.fillRect(0, 0, size.width, size.height);

            // ── 粒子 ──
            if (particlePositions.length !== PARTICLE_COUNT * 3) {
                particlePositions = new Float32Array(PARTICLE_COUNT * 3);
            }
            rotateParticles(field, spinTime, particlePositions);
            const particleProjection = projectScene(
                particlePositions,
                field.count,
                camera,
            );
            drawParticles(ctx, field, particleProjection, colors, pulse);

            // ── 多面体 ──
            const projection = projectScene(
                mesh.vertices,
                mesh.vertices.length / 3,
                camera,
            );

            // 面：先画远的；正面按光照着色填充，背面留空（透出后面的棱）
            const order = sortFacesByDepth(mesh, projection);
            ctx.save();
            for (let i = 0; i < order.length; i++) {
                const face = order[i];
                if (!isFrontFacing(mesh, projection, face)) {
                    continue;
                }
                const a = mesh.faces[face * 3];
                const b = mesh.faces[face * 3 + 1];
                const c = mesh.faces[face * 3 + 2];

                ctx.beginPath();
                ctx.moveTo(
                    projection.screen[a * 2],
                    projection.screen[a * 2 + 1],
                );
                ctx.lineTo(
                    projection.screen[b * 2],
                    projection.screen[b * 2 + 1],
                );
                ctx.lineTo(
                    projection.screen[c * 2],
                    projection.screen[c * 2 + 1],
                );
                ctx.closePath();

                // 朗伯光照：光从左上前方来
                const normal = faceNormal(mesh, projection, face);
                const light = Math.max(
                    0,
                    normal[0] * LIGHT.x +
                        normal[1] * LIGHT.y +
                        normal[2] * LIGHT.z,
                );
                // 朝上的面再亮一点，底下压暗，立体感更足
                const shade = 0.55 + light * 0.45 + Math.max(0, normal[1]) * 0.12;
                ctx.fillStyle = withAlpha(
                    shiftHue(colors.primary, -12 + light * 26),
                    Math.min(0.92, 0.42 + shade * 0.5),
                );
                ctx.fill();
            }
            ctx.restore();

            // 棱线：按深度分档描，近处亮而粗
            drawEdges(ctx, mesh, projection, colors, pulse);
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            pulse = 0;
            yaw = 0;
            spinTime = 0;
        },
    };
}

/** 深度 → 0（近）..1（远） */
function depthFactor(depth: number): number {
    return Math.max(0, Math.min(1, (depth + 1.4) / 2.8));
}

/** 深度落在哪一档：0 近 / 1 中 / 2 远 */
function bucketOf(factor: number): number {
    if (factor < 0.34) {
        return 0;
    }
    if (factor < 0.67) {
        return 1;
    }
    return 2;
}

/**
 * 粒子：越近越大越亮。
 */
function drawParticles(
    ctx: CanvasRenderingContext2D,
    field: IParticleField,
    projection: { screen: Float32Array; depths: Float32Array },
    colors: IVisualization.IThemeColors,
    pulse: number,
): void {
    ctx.save();
    for (let i = 0; i < field.count; i++) {
        const fade = 1 - depthFactor(projection.depths[i]);
        if (fade <= 0.02) {
            continue;
        }
        const size = 1 + fade * 3.4;
        const x = projection.screen[i * 2];
        const y = projection.screen[i * 2 + 1];
        ctx.globalAlpha = (0.25 + fade * 0.7) * (0.85 + pulse * 0.15);
        // 越近的粒子越白（靠近光源），越远越偏主题色
        ctx.fillStyle =
            fade > 0.75
                ? colors.text
                : shiftHue(colors.primary, -fade * 14);
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
    ctx.restore();
}

/**
 * 棱线：按两端平均深度分三档描线（近处亮而粗，远处暗而细）。
 */
function drawEdges(
    ctx: CanvasRenderingContext2D,
    mesh: ISceneMesh,
    projection: { screen: Float32Array; depths: Float32Array },
    colors: IVisualization.IThemeColors,
    pulse: number,
): void {
    const buckets = [
        { alpha: 0.95, lineWidth: 1.6, hueShift: 0 },
        { alpha: 0.55, lineWidth: 1.1, hueShift: -18 },
        { alpha: 0.24, lineWidth: 0.7, hueShift: -34 },
    ];

    ctx.save();
    ctx.lineCap = "round";
    const brightness = 0.8 + pulse * 0.2;

    for (let bucketIndex = 0; bucketIndex < buckets.length; bucketIndex++) {
        const bucket = buckets[bucketIndex];
        ctx.globalAlpha = Math.min(1, bucket.alpha * brightness);
        ctx.strokeStyle = shiftHue(colors.primary, bucket.hueShift);
        ctx.lineWidth = bucket.lineWidth;

        ctx.beginPath();
        for (let e = 0; e < mesh.edges.length; e += 2) {
            const from = mesh.edges[e];
            const to = mesh.edges[e + 1];
            const depth =
                (projection.depths[from] + projection.depths[to]) / 2;
            if (bucketOf(depthFactor(depth)) !== bucketIndex) {
                continue;
            }
            ctx.moveTo(
                projection.screen[from * 2],
                projection.screen[from * 2 + 1],
            );
            ctx.lineTo(
                projection.screen[to * 2],
                projection.screen[to * 2 + 1],
            );
        }
        ctx.stroke();
    }
    ctx.restore();
}
