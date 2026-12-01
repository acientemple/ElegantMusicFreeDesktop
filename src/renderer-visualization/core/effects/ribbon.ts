import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import { createImpulseTracker } from "./shared/pure.ts";
import {
    createRibbonGeometry,
    resolveRibbonGrid,
    ribbonDepthAlpha,
    updateRibbonGeometry,
    type IRibbonGeometry,
} from "./ribbon/pure.ts";

/**
 * 声波光带 —— 参考经典「3D 波形」可视化的视觉语言：
 * 一条带子沿着纵深铺开，波形在竖直方向起伏，
 * 相机偏航俯视着看过去，近处亮、远处淡，
 * 节拍时波形炸高、带子朝镜头冲过来。
 *
 * 和别的效果的区别：变形线框（wireframe）铺的是一张平面的三维网格，
 * 立体场景（scenery）转的是中心的多面体；
 * 声波光带把**时域波形本身**铺成一条空间里的带子，
 * 波峰沿着纵深斜着推进，像一条往远处流的光带。
 *
 * 几何计算全在 `ribbon/pure.ts`（零依赖、可单测），
 * 这里只负责喂数据 + 画画。
 */

/** 节拍时画面推近多少 */
const ZOOM_AMOUNT = 0.22;
/** 波形内容沿纵深流动的速度（每秒推进多少个采样） */
const SCROLL_SPEED = 8;

export function createRibbonEffect(): IVisualizationEffect {
    /** 流动的时间（秒） */
    let time = 0;
    /** 上一帧的时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 波形内容的滚动量（采样点） */
    let scroll = 0;
    /** 冲击追踪器：把节拍变成亮度 / 尺度 / 位置上的爆发 */
    let tracker = createImpulseTracker({ zoomAmount: ZOOM_AMOUNT });
    /** 复用的几何缓冲（网格尺寸不变时不再分配） */
    let geometry: IRibbonGeometry | null = null;
    /** 缓冲对应的网格尺寸，作为缓存键 */
    let geometryKey = "";

    return {
        id: "ribbon",
        nameKey: "settings.visualization.effect.ribbon",
        /** 留一点残影，带子流动时更有余韵 */
        trail: 0.06,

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
            // 节拍同时作用在三个维度：亮度（flash）、尺度（pulse / zoom）、位置（shake）
            const { pulse, flash, shake, zoom } = tracker.update(
                frame.beat,
                frame.level,
                dt,
            );

            // ── 网格与几何 ──
            const { rows, cols } = resolveRibbonGrid(size.width, size.height);
            const key = `${rows}x${cols}`;
            if (!geometry || geometryKey !== key) {
                geometry = createRibbonGeometry(rows, cols);
                geometryKey = key;
            }

            // 波形内容往观众方向流动；越响流得越快
            scroll += (SCROLL_SPEED + frame.level * SCROLL_SPEED * 1.6) * dt;

            updateRibbonGeometry(geometry, {
                waveform,
                width: size.width,
                height: size.height,
                // 相机在 ±15° 之间缓慢摆动
                yaw: 0.26 * Math.sin(time * 0.23) + 0.05 * Math.sin(time * 0.11),
                // 负俯仰 → 远处抬到画面上方，带子朝消失点收拢
                pitch: -0.17 + 0.05 * Math.sin(time * 0.17),
                focal: 380,
                amplitude: size.height * (0.15 + frame.level * 0.1),
                depthRange: size.height * 1.6,
                ribbonWidth: size.width * 1.2,
                scroll,
                // 整条波形铺满带子的宽度
                colStep: waveform.length / cols,
                // 相邻深度行错开一个采样 → 波峰斜着推进
                rowStep: 1,
                pulse,
                zoom,
            });

            // ── 画 ──
            const { positions, depths } = geometry;

            ctx.save();
            // 位置冲击：节拍时画面轻微抖动
            ctx.translate(
                Math.sin(time * 53) * shake * 5,
                Math.cos(time * 41) * shake * 4,
            );

            // 1) 带子的面：相邻两行之间铺一层，按深度雾化
            for (let row = 0; row < rows - 1; row++) {
                const depth = depths[row * cols];
                ctx.globalAlpha = ribbonDepthAlpha(depth) * 0.55;
                ctx.fillStyle = shiftHue(colors.primary, -14);
                ctx.beginPath();
                // 上一行：从左到右
                for (let col = 0; col < cols; col++) {
                    const index = row * cols + col;
                    const x = positions[index * 2];
                    const y = positions[index * 2 + 1];
                    if (col === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                // 下一行：从右到左
                for (let col = cols - 1; col >= 0; col--) {
                    const index = (row + 1) * cols + col;
                    ctx.lineTo(positions[index * 2], positions[index * 2 + 1]);
                }
                ctx.closePath();
                ctx.fill();
            }

            // 2) 波形线：每行一条，越近越亮越粗
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (let row = 0; row < rows; row++) {
                const depth = depths[row * cols];
                const fade = 1 - depth;
                ctx.globalAlpha = Math.min(
                    1,
                    (0.22 + fade * 0.62) * (0.8 + pulse * 0.3),
                );
                ctx.strokeStyle = shiftHue(colors.primary, -depth * 26);
                ctx.lineWidth = 0.8 + fade * 1.8;
                ctx.beginPath();
                for (let col = 0; col < cols; col++) {
                    const index = row * cols + col;
                    const x = positions[index * 2];
                    const y = positions[index * 2 + 1];
                    if (col === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.stroke();
            }

            // 3) 爆闪：节拍瞬间整幅图亮一下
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
                glow.addColorStop(0, withAlpha(colors.primary, 0.85));
                glow.addColorStop(1, withAlpha(colors.primary, 0));
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = Math.min(0.4, flash * 0.3);
                ctx.fillStyle = glow;
                ctx.fillRect(0, 0, size.width, size.height);
            }

            ctx.restore();
        },

        reset() {
            time = 0;
            lastTimestamp = 0;
            scroll = 0;
            tracker = createImpulseTracker({ zoomAmount: ZOOM_AMOUNT });
            geometry = null;
            geometryKey = "";
        },
    };
}
