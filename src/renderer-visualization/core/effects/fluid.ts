import type { IVisualizationEffect } from "../types.ts";
import { withAlpha } from "../color.ts";
import {
    advectField,
    buildVelocityField,
    planInjection,
    planVortices,
    type IVelocityField,
} from "./fluid/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/** 流体场的分辨率（格子数） */
const GRID_WIDTH = 32;
const GRID_HEIGHT = 18;
/** 频谱被切成多少段 —— 每段对应空间里的一条竖带 */
const BAND_COUNT = 8;
/** 每次平流的耗散系数 */
const DISSIPATION = 0.965;

/**
 * 流体涡旋 —— 魔幻组：被频谱驱动的涡旋流动。
 *
 * 早先这个效果在网格里**随机**撒能量，形状完全由自身的平流方程演化 ——
 * 音乐只决定「倒多少进去」，倒到哪儿全看运气，
 * 于是换首曲子涡旋照样长在老地方，看上去像在按自己的节奏转。
 *
 * 后来改成「按频段往固定竖带里注入」，位置确实跟着频谱走了，
 * 但画面还是一坨：没有速度场，密度就只会原地堆积，
 * 堆到极限后整屏糊成一块死色。
 *
 * 现在是完整的两步：
 * 1. **速度场由频谱生成** —— 每个频段在空间里对应一个涡旋源，
 *    强度就是该频段的能量，旋向按频段序号交替。
 * 2. **密度场被速度场搬运** —— 密度从频谱对应的位置注入，
 *    随后每帧沿速度场平流。
 *
 * 于是低音重时涡旋在左侧翻涌、高音亮时涡旋搬到右侧；
 * 旋律换了段落，涡旋的位置、强度、大小一起变。
 */
export function createFluidEffect(): IVisualizationEffect {
    /** 密度场：被速度场搬运的标量 */
    const density = new Float32Array(GRID_WIDTH * GRID_HEIGHT);
    const next = new Float32Array(GRID_WIDTH * GRID_HEIGHT);
    /** 速度场：随频谱每帧重算 */
    let velocity: IVelocityField = buildVelocityField(
        [],
        GRID_WIDTH,
        GRID_HEIGHT,
    );
    /** 复用的频谱剖面 */
    let profile = new Float32Array(BAND_COUNT * 4);

    return {
        id: "fluid",
        nameKey: "settings.visualization.effect.fluid",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (frequency && frequency.length) {
                if (profile.length !== BAND_COUNT * 4) {
                    profile = new Float32Array(BAND_COUNT * 4);
                }
                sampleSpectrumProfile(frequency, profile.length, profile);

                // ── 1. 频谱 → 速度场 ──
                const vortices = planVortices(
                    profile,
                    GRID_WIDTH,
                    GRID_HEIGHT,
                    BAND_COUNT,
                );
                velocity = buildVelocityField(
                    vortices,
                    GRID_WIDTH,
                    GRID_HEIGHT,
                    velocity,
                );

                // ── 2. 频谱 → 密度注入 ──
                // 注入点固定在频段对应的竖带上，不加随机抖动：
                // 随机会让同一段音乐每次播出的涡旋位置都不一样，
                // 那就又变成「按自己的节奏行动」了。
                const injections = planInjection(
                    profile,
                    GRID_WIDTH,
                    GRID_HEIGHT,
                    BAND_COUNT,
                );
                for (const injection of injections) {
                    density[
                        injection.row * GRID_WIDTH + injection.column
                    ] += injection.amount * 0.22;
                }
            }

            // ── 3. 密度沿速度场平流 ──
            advectField(
                density,
                next,
                velocity,
                GRID_WIDTH,
                GRID_HEIGHT,
                DISSIPATION,
            );

            // ── 渲染 ──
            const cellWidth = size.width / GRID_WIDTH;
            const cellHeight = size.height / GRID_HEIGHT;

            // 先找出本帧的峰值，用它做归一化 ——
            // 否则安静段落整场都暗、响的时候整场都亮，画面失去层次。
            let peak = 0;
            for (let i = 0; i < density.length; i++) {
                const value = density[i];
                if (Number.isFinite(value) && value > peak) {
                    peak = value;
                }
            }
            if (peak <= 0.001) {
                return;
            }
            const normalizer = 1 / peak;

            for (let y = 0; y < GRID_HEIGHT; y++) {
                for (let x = 0; x < GRID_WIDTH; x++) {
                    const value = density[y * GRID_WIDTH + x];
                    if (!Number.isFinite(value) || value <= 0.015) {
                        continue;
                    }
                    // 开方让暗部抬起来一些，暗部的涡旋结构才看得见
                    const normalized = Math.sqrt(value * normalizer);
                    const alpha = Math.min(0.85, normalized * 0.8);
                    ctx.fillStyle = withAlpha(colors.primary, alpha);
                    ctx.fillRect(
                        x * cellWidth,
                        y * cellHeight,
                        cellWidth + 1,
                        cellHeight + 1,
                    );
                }
            }
        },

        reset() {
            density.fill(0);
            next.fill(0);
            velocity = buildVelocityField([], GRID_WIDTH, GRID_HEIGHT);
        },
    };
}
