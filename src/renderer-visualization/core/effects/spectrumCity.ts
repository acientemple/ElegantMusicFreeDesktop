import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import {
    antennaLength,
    buildingHeights,
    buildingWidth,
    CITY_BUILDINGS,
    CITY_FLOOR_HEIGHT,
    CITY_WINDOWS_PER_FLOOR,
    windowBrightness,
} from "./spectrumCity/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 频谱都市 —— 频谱长成一座城市的天际线。
 *
 * 频谱被切成若干段，每段盖一栋楼：楼高 = 该频段的能量，
 * 窗格亮度 = 该频段的能量 + 节拍。天线长短也跟着楼高走。
 *
 * 于是低频区是摩天楼群、高频区是矮房子 ——
 * 天际线的形状**就是频谱的形状**，
 * 鼓点一砸，整条街的窗户同时亮起来。
 *
 * 与 `bars` 的区别：柱子是「一排频谱」，这里是把频谱**当成城市**来画，
 * 有楼、有层、有窗、有天线。
 */

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 256;

export function createSpectrumCityEffect(): IVisualizationEffect {
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的楼高缓冲 */
    let heights = new Float32Array(CITY_BUILDINGS);

    return {
        id: "spectrumCity",
        nameKey: "settings.visualization.effect.spectrumCity",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);
            heights = buildingHeights(profile, CITY_BUILDINGS, heights);

            const groundY = size.height * 0.88;
            const maxHeight = groundY - size.height * 0.06;
            const slot = buildingWidth(size.width, CITY_BUILDINGS);
            const buildingPixelWidth = Math.max(2, slot * 0.82);

            ctx.save();
            ctx.textBaseline = "bottom";

            for (let i = 0; i < CITY_BUILDINGS; i++) {
                const energy = heights[i] ?? 0;
                const x = i * slot + (slot - buildingPixelWidth) / 2;
                const buildingHeight = Math.max(2, energy * maxHeight);
                const topY = groundY - buildingHeight;

                // 楼身
                ctx.fillStyle = withAlpha(colors.primary, 0.16 + energy * 0.24);
                ctx.fillRect(x, topY, buildingPixelWidth, buildingHeight);

                // 楼身轮廓
                ctx.strokeStyle = withAlpha(colors.primary, 0.7);
                ctx.lineWidth = 1;
                ctx.strokeRect(x + 0.5, topY + 0.5, buildingPixelWidth - 1, buildingHeight - 1);

                // 天线：楼越高越明显
                const antenna = antennaLength(energy, maxHeight * 0.22);
                if (antenna > 1) {
                    const antennaX = x + buildingPixelWidth / 2;
                    ctx.strokeStyle = withAlpha(colors.text, 0.55);
                    ctx.beginPath();
                    ctx.moveTo(antennaX, topY);
                    ctx.lineTo(antennaX, topY - antenna);
                    ctx.stroke();
                    // 塔尖的航障灯：跟着节拍闪
                    if (frame.beat > 0.3) {
                        ctx.fillStyle = withAlpha(
                            shiftHue(colors.primary, 40),
                            Math.min(1, frame.beat),
                        );
                        ctx.beginPath();
                        ctx.arc(antennaX, topY - antenna, 1.8, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }

                // 窗格
                const floors = Math.floor(buildingHeight / CITY_FLOOR_HEIGHT);
                if (floors > 0) {
                    const windowSize = Math.max(
                        1.5,
                        (buildingPixelWidth - 3) / CITY_WINDOWS_PER_FLOOR - 1,
                    );
                    for (let floor = 0; floor < floors; floor++) {
                        for (let w = 0; w < CITY_WINDOWS_PER_FLOOR; w++) {
                            // 窗格相位：不同窗错开，避免整栋楼同时亮
                            const phase =
                                ((floor * 7 + w * 13 + i * 3) % 11) / 10;
                            const brightness = windowBrightness(
                                energy,
                                frame.beat,
                                phase,
                            );
                            if (brightness <= 0.05) {
                                continue;
                            }
                            const wx =
                                x +
                                2 +
                                w * (windowSize + 1);
                            const wy =
                                groundY -
                                (floor + 1) * CITY_FLOOR_HEIGHT +
                                2;
                            ctx.fillStyle = withAlpha(
                                colors.text,
                                Math.min(1, brightness),
                            );
                            ctx.fillRect(wx, wy, windowSize, windowSize * 1.4);
                        }
                    }
                }
            }

            // 地面线
            ctx.strokeStyle = withAlpha(colors.primary, 0.8);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, groundY);
            ctx.lineTo(size.width, groundY);
            ctx.stroke();

            ctx.restore();
        },

        reset() {
            heights = new Float32Array(CITY_BUILDINGS);
        },
    };
}
