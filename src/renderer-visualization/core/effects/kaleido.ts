import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import { createImpulseTracker } from "./shared/pure.ts";
import {
    KALEIDO_SECTORS,
    createKaleidoGeometry,
    resolveKaleidoSamples,
    updateKaleidoGeometry,
    type IKaleidoGeometry,
} from "./kaleido/pure.ts";

/**
 * 万花筒 —— 参考实体万花筒镜片的视觉语言：
 * 一条波形在极坐标下被切成 6 个扇区，相邻扇区互为镜像，
 * 整圈花纹随时间缓缓旋转；节拍到来的瞬间花瓣炸开、画面向观众压近。
 *
 * 和别的效果的区别：变形线框（wireframe）铺的是一张平面的三维网格，
 * 立体场景（scenery）转的是中心的多面体；
 * 万花筒是**平面上的旋转对称**，全部信息来自一条波形曲线。
 *
 * 几何计算全在 `kaleido/pure.ts`（零依赖、可单测），
 * 这里只负责喂数据 + 画画。
 */

/** 相邻扇区的色相偏移（度）—— 越靠后的扇区越偏冷，做出层次 */
const SECTOR_HUE_STEP = 14;
/** 节拍时画面推近多少 */
const ZOOM_AMOUNT = 0.18;

export function createKaleidoEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 冲击追踪器：把节拍变成亮度 / 尺度 / 位置上的爆发 */
    let tracker = createImpulseTracker({ zoomAmount: ZOOM_AMOUNT });
    /** 复用的几何缓冲（采样点数不变时不再分配） */
    let geometry: IKaleidoGeometry | null = null;
    /** 缓冲对应的采样点数，作为缓存键 */
    let geometryKey = "";

    return {
        id: "kaleido",
        nameKey: "settings.visualization.effect.kaleido",
        /** 留一点残影，花纹转动时更有余韵 */
        trail: 0.08,

        render(ctx, size, frame, colors) {
            const waveform = frame.waveform;
            if (!waveform || waveform.length === 0) {
                return;
            }

            // ── 时间推进 ──
            const now =
                typeof performance !== "undefined" ? performance.now() : 0;
            let dt = 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                // 卡顿时钳住步长，免得画面一下子跳过去
                dt = Math.min(0.1, (now - lastTimestamp) / 1000);
                time += dt;
            }
            lastTimestamp = now;

            // ── 冲击 ──
            // 节拍同时作用在三个维度：亮度（flash）、尺度（zoom）、位置（shake / pulse）
            const { pulse, flash, shake, zoom } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            // ── 几何 ──
            const samples = resolveKaleidoSamples(size.width, size.height);
            const key = String(samples);
            if (!geometry || geometryKey !== key) {
                geometry = createKaleidoGeometry(KALEIDO_SECTORS, samples);
                geometryKey = key;
            }
            updateKaleidoGeometry(geometry, {
                waveform,
                centerX: size.width / 2,
                centerY: size.height / 2,
                baseRadius: Math.min(size.width, size.height) * 0.26,
                // 幅度随响度自适应：安静段落自然收敛
                amplitude: 0.4 + frame.level * 0.3,
                samples,
                rotation: time * 0.16,
                phase: (time * 0.06) % 1,
                pulse,
                petalCount: 6,
                zoom,
            });

            // ── 画 ──
            const {
                positions,
                radii,
                samplesPerSector,
                sectorCount,
            } = geometry;

            ctx.save();
            // 位置冲击：节拍时画面轻微抖动
            ctx.translate(
                Math.sin(time * 47) * shake * 4,
                Math.cos(time * 39) * shake * 4,
            );
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            for (let sector = 0; sector < sectorCount; sector++) {
                const hue = sector * SECTOR_HUE_STEP;
                // 每个扇区的平均半径：用来定线宽（外圈粗、内圈细）
                let radiusSum = 0;
                for (let i = 0; i < samplesPerSector; i++) {
                    radiusSum += radii[sector * samplesPerSector + i];
                }
                const avgRadius = radiusSum / samplesPerSector;

                // 外层：宽而柔的一笔，做辉光
                ctx.globalAlpha = Math.min(1, 0.3 + pulse * 0.35);
                ctx.strokeStyle = shiftHue(colors.primary, hue);
                ctx.lineWidth = 2.5 + pulse * 4 + avgRadius * 0.02;
                ctx.shadowColor = colors.primary;
                ctx.shadowBlur = 6 + pulse * 18;
                strokeSector(ctx, positions, sector, samplesPerSector);

                // 内层：细而亮的一笔，用文字色提亮，形成「发光的花纹」
                ctx.globalAlpha = Math.min(1, 0.45 + pulse * 0.45);
                ctx.strokeStyle = colors.text;
                ctx.lineWidth = 1 + pulse * 1.6;
                ctx.shadowBlur = 0;
                strokeSector(ctx, positions, sector, samplesPerSector);
            }

            // 爆闪：节拍瞬间整幅图亮一下
            if (flash > 0.01) {
                const cx = size.width / 2;
                const cy = size.height / 2;
                const glowRadius = Math.max(size.width, size.height) * 0.6;
                const glow = ctx.createRadialGradient(
                    cx,
                    cy,
                    0,
                    cx,
                    cy,
                    glowRadius,
                );
                glow.addColorStop(0, withAlpha(colors.primary, 0.9));
                glow.addColorStop(1, withAlpha(colors.primary, 0));
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = Math.min(0.42, flash * 0.32);
                ctx.fillStyle = glow;
                ctx.fillRect(0, 0, size.width, size.height);
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            tracker = createImpulseTracker({ zoomAmount: ZOOM_AMOUNT });
            geometry = null;
            geometryKey = "";
        },
    };
}

/**
 * 把一个扇区连成一条折线（不描边，只走路径）。
 */
function strokeSector(
    ctx: CanvasRenderingContext2D,
    positions: Float32Array,
    sector: number,
    samplesPerSector: number,
): void {
    ctx.beginPath();
    for (let i = 0; i < samplesPerSector; i++) {
        const index = sector * samplesPerSector + i;
        const x = positions[index * 2];
        const y = positions[index * 2 + 1];
        if (i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    }
    ctx.stroke();
}
