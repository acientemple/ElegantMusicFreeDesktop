import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    GRID_COLUMNS,
    GRID_ROWS,
    gridCellAlpha,
    gridCellEnergy,
    gridCellScale,
    gridHotspot,
} from "./beatGrid/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 律动方格 —— 一面随频谱起伏的方块墙。
 *
 * 网格的每一格对应频谱上的一段：该段有多响，格子就多大、多亮。
 * 于是一面墙的起伏就是频谱的形状。
 *
 * 与 `bars` 的区别：柱子是「一排频谱」，这里是把频谱铺成一面墙，
 * 有空间感、有焦点（正在响的那一段格外显眼），
 * 节拍一到整墙一起胀一下再缩回去。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;

export function createBeatGridEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);

    return {
        id: "beatGrid",
        nameKey: "settings.visualization.effect.beatGrid",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            const total = GRID_COLUMNS * GRID_ROWS;
            const cellWidth = size.width / GRID_COLUMNS;
            const cellHeight = size.height / GRID_ROWS;
            const baseSize = Math.min(cellWidth, cellHeight);

            ctx.save();
            for (let row = 0; row < GRID_ROWS; row++) {
                for (let column = 0; column < GRID_COLUMNS; column++) {
                    const index = row * GRID_COLUMNS + column;
                    const energy = gridCellEnergy(profile, index, total);
                    const hot = gridHotspot(profile, index, total);
                    const scale = gridCellScale(energy, frame.beat);
                    const alpha = gridCellAlpha(energy, frame.beat, hot);
                    if (alpha <= 0.06) {
                        continue;
                    }

                    const cx = (column + 0.5) * cellWidth;
                    const cy = (row + 0.5) * cellHeight;
                    const half = (baseSize * scale) / 2;

                    // 热区用文字色，普通格用主题色
                    const color =
                        hot > 0.55 ? colors.text : shiftHue(colors.primary, hot * 30);

                    // 底层：一圈柔光，把格子之间的空隙填出层次
                    ctx.fillStyle = withAlpha(color, alpha * 0.22);
                    ctx.beginPath();
                    ctx.arc(cx, cy, half * 1.5, 0, Math.PI * 2);
                    ctx.fill();

                    // 主体：圆角方块
                    ctx.fillStyle = withAlpha(color, alpha);
                    ctx.beginPath();
                    ctx.roundRect(
                        cx - half,
                        cy - half,
                        half * 2,
                        half * 2,
                        Math.min(half * 0.35, 6),
                    );
                    ctx.fill();

                    // 高热区再补一层亮核
                    if (hot > 0.7) {
                        ctx.fillStyle = withAlpha(colors.text, alpha * 0.7);
                        ctx.beginPath();
                        ctx.arc(cx, cy, half * 0.32, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }
            ctx.restore();
        },

        reset() {
            profile = new Float32Array(PROFILE_COLUMNS);
        },
    };
}
