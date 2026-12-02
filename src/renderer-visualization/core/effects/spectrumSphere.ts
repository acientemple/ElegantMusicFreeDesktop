import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    sphereProject,
    sphereRadiusOffset,
    sphereVertex,
    SPHERE_LAT,
    SPHERE_LON,
} from "./spectrumSphere/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 频谱球 —— 球面随音乐一鼓一瘪。
 *
 * 一张经纬网铺在球面上，每个顶点沿法线方向被频谱推开或拉回：
 * 球面于是随音乐起伏，鼓点砸下来时整个球往外涨。
 * 球缓慢自转，音乐一变，球的形状就跟着变。
 *
 * 与 `scenery`（立体场景）的区别：场景转的是中心的一个多面体，
 * 形状由固定的二十面体细分而来；这里是一整张连续的球面经纬网，
 * 每个顶点独立地被频谱推动。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;
/** 焦距 */
const FOCAL = 3.4;

export function createSpectrumSphereEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 自转角 */
    let spin = 0;
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;

    return {
        id: "spectrumSphere",
        nameKey: "settings.visualization.effect.spectrumSphere",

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
            // 偏置取 1：经度在**对数频率**上等距。
            //
            // 用默认的 u^1.6 偏置（为横向频谱图设计的）会把半边球面
            // 压在几百赫兹以下、另一半摊到几 kilohertz ——
            // 球面上真正会动的方向只剩一小块。
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile, 1);

            let energy = 0;
            for (let i = 0; i < profile.length; i++) {
                if (profile[i] > energy) {
                    energy = profile[i];
                }
            }
            // 自转速度由能量决定：安静时球几乎停住，音乐起来才转得起来。
            spin += dt * (0.015 + energy * 0.55);

            const cx = size.width / 2;
            const cy = size.height / 2;
            const baseRadius = Math.min(size.width, size.height) * 0.32;

            // 预先算好所有顶点
            const count = (SPHERE_LAT + 1) * SPHERE_LON;
            const px = new Float32Array(count);
            const py = new Float32Array(count);
            const pd = new Float32Array(count);
            for (let lat = 0; lat <= SPHERE_LAT; lat++) {
                for (let lon = 0; lon < SPHERE_LON; lon++) {
                    const vertex = sphereVertex(lon, SPHERE_LON, lat, SPHERE_LAT);
                    const offset = sphereRadiusOffset(profile, lon, SPHERE_LON);
                    // 节拍时整个球往外涨一点
                    const beatScale = 1 + frame.beat * 0.14;
                    const radius = baseRadius * (1 + offset + 0.1) * beatScale;

                    // 自转：绕 Y 轴转，再绕 X 轴俯仰
                    const cosSpin = Math.cos(spin);
                    const sinSpin = Math.sin(spin);
                    const rx = vertex.x * cosSpin - vertex.z * sinSpin;
                    const rz = vertex.x * sinSpin + vertex.z * cosSpin;
                    const pitch = Math.sin(spin * 0.7) * 0.35;
                    const cosPitch = Math.cos(pitch);
                    const sinPitch = Math.sin(pitch);
                    const ry = vertex.y * cosPitch - rz * sinPitch;
                    const rz2 = vertex.y * sinPitch + rz * cosPitch;

                    const projected = sphereProject(
                        rx,
                        ry,
                        rz2,
                        radius,
                        cx,
                        cy,
                        FOCAL,
                    );
                    const index = lat * SPHERE_LON + lon;
                    px[index] = projected.sx;
                    py[index] = projected.sy;
                    pd[index] = projected.depth;
                }
            }

            ctx.save();
            ctx.lineCap = "round";

            // ── 纬线 ──
            for (let lat = 0; lat <= SPHERE_LAT; lat++) {
                ctx.beginPath();
                for (let lon = 0; lon <= SPHERE_LON; lon++) {
                    const index = lat * SPHERE_LON + (lon % SPHERE_LON);
                    if (lon === 0) {
                        ctx.moveTo(px[index], py[index]);
                    } else {
                        ctx.lineTo(px[index], py[index]);
                    }
                }
                ctx.strokeStyle = withAlpha(colors.primary, 0.42);
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            // ── 经线 ──
            for (let lon = 0; lon < SPHERE_LON; lon++) {
                ctx.beginPath();
                for (let lat = 0; lat <= SPHERE_LAT; lat++) {
                    const index = lat * SPHERE_LON + lon;
                    if (lat === 0) {
                        ctx.moveTo(px[index], py[index]);
                    } else {
                        ctx.lineTo(px[index], py[index]);
                    }
                }
                ctx.strokeStyle = withAlpha(colors.primary, 0.32);
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            // ── 迎面的一批节点：亮起来，像球面上浮着星点 ──
            for (let lat = 0; lat <= SPHERE_LAT; lat += 2) {
                for (let lon = 0; lon < SPHERE_LON; lon += 2) {
                    const index = lat * SPHERE_LON + lon;
                    if (pd[index] < 0.55) {
                        continue;
                    }
                    const brightness = (pd[index] - 0.55) / 0.45;
                    ctx.fillStyle = withAlpha(
                        brightness > 0.7 ? colors.text : shiftHue(colors.primary, 20),
                        Math.min(1, brightness * 0.9),
                    );
                    ctx.beginPath();
                    ctx.arc(px[index], py[index], 1.2 + brightness * 2.2, 0, Math.PI * 2);
                    ctx.fill();
                }
            }

            // ── 球心的辉光：低频越多越亮 ──
            const glow = ctx.createRadialGradient(
                cx,
                cy,
                0,
                cx,
                cy,
                baseRadius * 1.6,
            );
            glow.addColorStop(0, withAlpha(colors.primary, 0.14 + energy * 0.16));
            glow.addColorStop(1, withAlpha(colors.primary, 0));
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius * 1.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.restore();
        },

        reset() {
            spin = 0;
            lastTimestamp = 0;
            profile = new Float32Array(PROFILE_COLUMNS);
        },
    };
}
