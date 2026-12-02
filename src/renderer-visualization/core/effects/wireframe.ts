import type { IVisualizationEffect } from "../types.ts";
import { shiftHue } from "../color.ts";
import {
    createWireframeGeometry,
    resolveGridSize,
    sampleSpectrumProfile,
    updateWireframeGeometry,
    type IWireframeGeometry,
} from "./wireframe/pure.ts";

/**
 * 变形线框 —— 参考 SoundSpectrum「WhiteCap」的视觉语言：
 * 一张铺满窗口的三维线框网格，顶点随真实频谱起伏，
 * 远处淡、近处亮，节拍到来时整体脉冲。
 *
 * 几何计算全在 `wireframe/pure.ts`（零依赖、可单测），
 * 这里只负责喂数据 + 画线。
 */

/** 深度分档：近 / 中 / 远 */
interface IDepthBucket {
    /** alpha 系数 */
    alpha: number;
    /** 线宽 */
    lineWidth: number;
    /** 色相偏移（度），远处的线偏冷 */
    hueShift: number;
}

const DEPTH_BUCKETS: IDepthBucket[] = [
    { alpha: 0.9, lineWidth: 1.6, hueShift: 0 },
    { alpha: 0.5, lineWidth: 1.1, hueShift: -18 },
    { alpha: 0.22, lineWidth: 0.7, hueShift: -34 },
];

/** 相机俯仰角（弧度）—— 太大就看不见地面了 */
const CAMERA_PITCH = 0.42;

/** 边的深度落在哪一档 */
function bucketOf(depth: number): number {
    if (depth < 0.34) {
        return 0;
    }
    if (depth < 0.67) {
        return 1;
    }
    return 2;
}

export function createWireframeEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 节拍脉冲的衰减量 */
    let pulse = 0;
    /** 复用的几何缓冲（尺寸不变时不再分配） */
    let geometry: IWireframeGeometry | null = null;
    /** 缓冲对应的网格尺寸，作为缓存键 */
    let geometryKey = "";
    /** 复用的频谱剖面 */
    let profile = new Float32Array(0);

    return {
        id: "wireframe",
        nameKey: "settings.visualization.effect.wireframe",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            // ── 时间推进 ──
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                // 卡顿时钳住步长，免得画面一下子跳过去
                time += Math.min(0.1, (now - lastTimestamp) / 1000);
            }
            lastTimestamp = now;

            // ── 节拍脉冲 ──
            if (frame.beat > pulse) {
                pulse = frame.beat;
            }
            pulse *= 0.9;

            // ── 网格分辨率与缓冲 ──
            const { rows, cols } = resolveGridSize(size.width, size.height);
            const key = `${rows}x${cols}`;
            if (!geometry || geometryKey !== key) {
                geometry = createWireframeGeometry(rows, cols);
                geometryKey = key;
            }
            if (profile.length !== cols) {
                profile = new Float32Array(cols);
            }

            // ── 数据 ──
            sampleSpectrumProfile(frequency, cols, profile);
            // 幅度随响度自适应：安静段落自然收敛，热闹段落才张得开
            const amplitude =
                size.height *
                (0.16 + 0.14 * Math.min(1, frame.level * 2.5));
            // 相机在 ±20° 之间缓慢摆动，永远不转到背面。
            // 摆动的**幅度由频谱能量决定**：音乐一停，相机就基本不动了 ——
            // 之前它是纯时间项，无论有没有音乐都在晃，
            // 「自己动」因此压过了「跟着音乐动」。
            let profileEnergy = 0;
            for (let i = 0; i < profile.length; i++) {
                if (profile[i] > profileEnergy) {
                    profileEnergy = profile[i];
                }
            }
            const sway =
                0.25 +
                0.75 *
                    Math.min(
                        1,
                        profileEnergy * 1.4 + frame.level * 0.5,
                    );
            const rotation =
                sway *
                (0.32 * Math.sin(time * 0.22) + 0.06 * Math.sin(time * 0.11));

            updateWireframeGeometry(geometry, {
                rows,
                cols,
                profile,
                width: size.width,
                height: size.height,
                rotation,
                pitch: CAMERA_PITCH,
                amplitude,
                time,
                beat: pulse,
            });

            // ── 画线 ──
            const { positions, depths, edges } = geometry;
            ctx.save();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            // 节拍时整体提亮
            const brightness = 0.75 + pulse * 0.25;

            for (let bucketIndex = 0; bucketIndex < DEPTH_BUCKETS.length; bucketIndex++) {
                const bucket = DEPTH_BUCKETS[bucketIndex];
                ctx.globalAlpha = Math.min(1, bucket.alpha * brightness);
                ctx.strokeStyle = shiftHue(colors.primary, bucket.hueShift);
                ctx.lineWidth = bucket.lineWidth;

                ctx.beginPath();
                for (let e = 0; e < edges.length; e += 2) {
                    const from = edges[e];
                    const to = edges[e + 1];
                    const depth = (depths[from] + depths[to]) / 2;
                    if (bucketOf(depth) !== bucketIndex) {
                        continue;
                    }
                    ctx.moveTo(positions[from * 2], positions[from * 2 + 1]);
                    ctx.lineTo(positions[to * 2], positions[to * 2 + 1]);
                }
                ctx.stroke();
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            pulse = 0;
            geometry = null;
            geometryKey = "";
            profile = new Float32Array(0);
        },
    };
}
