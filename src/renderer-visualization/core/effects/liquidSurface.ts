import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    surfaceHeight,
    surfaceLift,
    surfaceProject,
    SURFACE_COLUMNS,
    SURFACE_ROWS,
} from "./liquidSurface/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 液态波面 —— 一张随音乐起伏的液面。
 *
 * 横向铺开的是频率（近处低频、远处高频），
 * 纵深是「离观众多远」。顶点高度直接来自频谱，
 * 于是低频区的浪在眼前起伏、高频区的浪挤在地平线上。
 * 节拍一到，最近的一排浪会猛地立起来。
 *
 * 与 `wireframe`（变形线框）的区别：线框是一张**平面的**网格，
 * 这里有明确的透视与地平线，看起来像真的液面。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;
/** 浪高（像素） */
const WAVE_RANGE = 90;

export function createLiquidSurfaceEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);

    return {
        id: "liquidSurface",
        nameKey: "settings.visualization.effect.liquidSurface",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            // 算出所有顶点的屏幕坐标
            const xs: number[] = [];
            const ys: number[] = [];
            for (let row = 0; row < SURFACE_ROWS; row++) {
                const depth = row / (SURFACE_ROWS - 1);
                for (let column = 0; column < SURFACE_COLUMNS; column++) {
                    const point = surfaceProject(
                        column,
                        SURFACE_COLUMNS,
                        row,
                        SURFACE_ROWS,
                        size.width,
                        size.height,
                    );
                    const height = surfaceHeight(
                        profile,
                        column,
                        SURFACE_COLUMNS,
                        depth,
                    );
                    // 节拍让近处的浪立起来
                    const beatLift = row === 0 ? frame.beat * 0.5 : 0;
                    const lift = surfaceLift(
                        Math.min(1, height + beatLift),
                        depth,
                        WAVE_RANGE,
                    );
                    xs.push(point.x);
                    ys.push(point.y - lift);
                }
            }

            ctx.save();
            ctx.lineJoin = "round";
            ctx.lineCap = "round";

            // ── 纵向线（沿纵深） ──
            for (let column = 0; column < SURFACE_COLUMNS; column++) {
                ctx.beginPath();
                for (let row = 0; row < SURFACE_ROWS; row++) {
                    const index = row * SURFACE_COLUMNS + column;
                    if (row === 0) {
                        ctx.moveTo(xs[index], ys[index]);
                    } else {
                        ctx.lineTo(xs[index], ys[index]);
                    }
                }
                // 近处亮、远处淡
                ctx.strokeStyle = withAlpha(colors.primary, 0.75);
                ctx.lineWidth = 1.6;
                ctx.stroke();
            }

            // ── 横向线（等高线） ──
            for (let row = 0; row < SURFACE_ROWS; row++) {
                ctx.beginPath();
                for (let column = 0; column < SURFACE_COLUMNS; column++) {
                    const index = row * SURFACE_COLUMNS + column;
                    if (column === 0) {
                        ctx.moveTo(xs[index], ys[index]);
                    } else {
                        ctx.lineTo(xs[index], ys[index]);
                    }
                }
                const depth = row / (SURFACE_ROWS - 1);
                ctx.strokeStyle = withAlpha(
                    shiftHue(colors.primary, -depth * 26),
                    0.2 + (1 - depth) * 0.55,
                );
                ctx.lineWidth = 0.8 + (1 - depth) * 1.4;
                ctx.stroke();
            }

            // ── 浪尖高光：把「水」的感觉点出来 ──
            ctx.beginPath();
            for (let column = 0; column < SURFACE_COLUMNS; column++) {
                const index = column;
                if (column === 0) {
                    ctx.moveTo(xs[index], ys[index]);
                } else {
                    ctx.lineTo(xs[index], ys[index]);
                }
            }
            ctx.strokeStyle = withAlpha(colors.text, 0.85);
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.restore();
        },

        reset() {
            profile = new Float32Array(PROFILE_COLUMNS);
        },
    };
}
