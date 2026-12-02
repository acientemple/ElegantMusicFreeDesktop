import type { IVisualizationEffect } from "../types.ts";
import { parseThemeColor } from "../color.ts";
import {
    advanceFalls,
    createFallsState,
    fallsAge,
    fallsValue,
    FALLS_COLUMNS,
    writeFallsRow,
    type IFallsState,
} from "./spectrumFalls/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 频谱瀑布 —— 把频谱沿时间轴铺开。
 *
 * 横轴是频率，纵轴是时间：每一行是某一刻的频谱剖面，
 * 新的一行不断从顶上推下来。于是画面里留着**音乐刚刚走过的痕迹** ——
 * 别的效果只画「此刻」，看不出旋律的走向；
 * 这里能看到副歌怎么涌上来、间奏怎么塌下去。
 *
 * 与 `bars` / `spectrum` 的区别：那两个画的是**当前**频谱，
 * 这里是频谱的**历史**。
 */

/** 频谱剖面的列数（比瀑布列数密，取峰值用） */
const PROFILE_COLUMNS = 256;

export function createSpectrumFallsEffect(): IVisualizationEffect {
    let state: IFallsState = createFallsState(64);
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的像素缓冲 */
    let imageData: ImageData | null = null;
    /** 复用的离屏画布（贴到主画布前先画在它上面） */
    let buffer: HTMLCanvasElement | null = null;
    let bufferCtx: CanvasRenderingContext2D | null = null;

    return {
        id: "spectrumFalls",
        nameKey: "settings.visualization.effect.spectrumFalls",

        init(_ctx, size) {
            // 每行一个 CSS 像素：行数 = 画面高度
            state = createFallsState(
                Math.max(8, Math.ceil(size.height)),
                FALLS_COLUMNS,
            );
            imageData = null;
            if (!buffer) {
                buffer = document.createElement("canvas");
            }
            buffer.width = state.columns;
            buffer.height = state.rows;
            bufferCtx = buffer.getContext("2d");
        },

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            if (state.rows !== Math.max(8, Math.ceil(size.height))) {
                state = createFallsState(
                    Math.max(8, Math.ceil(size.height)),
                    FALLS_COLUMNS,
                );
            }
            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            // ── 把当前频谱写进顶部一行，整体下移 ──
            advanceFalls(state);
            writeFallsRow(state, profile);

            // ── 渲染：逐像素上色 ──
            const columns = state.columns;
            const rows = state.rows;
            if (!imageData || imageData.width !== columns || imageData.height !== rows) {
                imageData = ctx.createImageData(columns, rows);
            }
            const data = imageData.data;

            // 主题色解析不出来时退回文字色
            const base = parseThemeColor(colors.primary) ??
                parseThemeColor(colors.text) ?? [255, 255, 255];

            for (let row = 0; row < rows; row++) {
                // 越老越暗：音乐的痕迹自然淡出
                const fade = Math.pow(1 - fallsAge(state, row), 0.7);
                for (let column = 0; column < columns; column++) {
                    const value = fallsValue(state, row, column);
                    const index = (row * columns + column) * 4;
                    if (value <= 0.01) {
                        data[index] = 0;
                        data[index + 1] = 0;
                        data[index + 2] = 0;
                        data[index + 3] = 0;
                        continue;
                    }
                    const intensity = Math.min(1, value) * fade;
                    // 亮的部分往白色提，做出「发光的热力图」观感
                    const hot = Math.pow(intensity, 2.2);
                    data[index] = Math.round(
                        base[0] * intensity + 255 * hot * 0.55,
                    );
                    data[index + 1] = Math.round(
                        base[1] * intensity + 255 * hot * 0.55,
                    );
                    data[index + 2] = Math.round(
                        base[2] * intensity + 255 * hot * 0.55,
                    );
                    data[index + 3] = Math.round(255 * Math.min(1, intensity * 1.35));
                }
            }

            // 贴到画面上：横向拉伸铺满、纵向逐像素对应
            if (!buffer || !bufferCtx) {
                return;
            }
            buffer.width = columns;
            buffer.height = rows;
            bufferCtx.putImageData(imageData, 0, 0);

            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(buffer, 0, 0, size.width, size.height);
            ctx.restore();
        },

        reset() {
            state = createFallsState(state.rows, state.columns);
            imageData = null;
        },
    };
}
