import type { IVisualizationEffect } from "../types.ts";
import { withAlpha } from "../color.ts";
import {
    batteryJitter,
    batterySurface,
    BATTERY_SURFACE_SAMPLES,
} from "./battery/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 电池 —— WMP「其他组」的代表效果。
 *
 * 液面高度就是「电量」：由音乐能量积分而来（放电慢、充电快），
 * 电量低于 20% 时变红，节拍时轻微抖动。
 *
 * 早先的液面是一根**平直的柱子**，抖动位置还用了 `Math.random()` ——
 * 每次刷新抖的方向都不一样，看上去像在按自己的节奏晃。
 * 现在改成：**液面轮廓由频谱塑形**（起伏的液面跟着音乐走），
 * 抖动改为**确定性正弦**（方向与相位由时间与节拍决定，规律而不闪烁）。
 */
export function createBatteryEffect(): IVisualizationEffect {
    /** 当前电量 0..1 */
    let charge = 0;
    /** 节拍抖动量 */
    let shake = 0;
    /** 累计时间（秒） */
    let time = 0;
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;
    /** 复用的频谱剖面 */
    let profile = new Float32Array(BATTERY_SURFACE_SAMPLES);
    /** 复用的液面轮廓 */
    const surface = new Float32Array(BATTERY_SURFACE_SAMPLES);

    return {
        id: "battery",
        nameKey: "settings.visualization.effect.battery",

        render(ctx, size, frame, colors) {
            const dt = 1 / 60;
            const now = typeof performance !== "undefined" ? performance.now() : 0;
            if (lastTimestamp > 0 && now > lastTimestamp) {
                time += Math.min(0.1, (now - lastTimestamp) / 1000);
            }
            lastTimestamp = now;

            // 充电快、放电慢
            charge += (frame.level - 0.02) * (dt / 8);
            charge = Math.max(0, Math.min(1, charge));

            if (frame.beat > shake) {
                shake = frame.beat;
            }
            shake *= 0.86;

            const batteryWidth = Math.min(size.width * 0.34, 120);
            const batteryHeight = Math.min(size.height * 0.62, 190);
            const jitter = batteryJitter(shake, time);
            const x = (size.width - batteryWidth) / 2 + jitter.dx;
            const y = (size.height - batteryHeight) / 2 + jitter.dy;
            const border = 3;
            const capWidth = batteryWidth * 0.36;
            const capHeight = 6;

            const low = charge < 0.2;
            const fillColor = low ? "#e5544b" : colors.primary;

            // 外壳
            ctx.strokeStyle = withAlpha(colors.text, 0.75);
            ctx.lineWidth = border;
            ctx.beginPath();
            ctx.roundRect(
                x,
                y,
                batteryWidth,
                batteryHeight,
                Math.min(10, batteryWidth / 8),
            );
            ctx.stroke();

            // 顶部触点
            ctx.fillStyle = withAlpha(colors.text, 0.75);
            ctx.beginPath();
            ctx.roundRect(
                x + (batteryWidth - capWidth) / 2,
                y - capHeight,
                capWidth,
                capHeight,
                2,
            );
            ctx.fill();

            // ── 液面：轮廓由频谱塑形 ──
            if (frame.frequency && frame.frequency.length) {
                if (profile.length !== BATTERY_SURFACE_SAMPLES) {
                    profile = new Float32Array(BATTERY_SURFACE_SAMPLES);
                }
                sampleSpectrumProfile(
                    frame.frequency,
                    BATTERY_SURFACE_SAMPLES,
                    profile,
                );
            }
            batterySurface(
                profile,
                BATTERY_SURFACE_SAMPLES,
                0.14,
                surface,
            );

            const innerHeight = batteryHeight - border * 2;
            const innerWidth = batteryWidth - border * 2;
            const baseline = y + border + innerHeight * (1 - charge);

            ctx.beginPath();
            for (let i = 0; i < BATTERY_SURFACE_SAMPLES; i++) {
                const u = i / (BATTERY_SURFACE_SAMPLES - 1);
                const px = x + border + u * innerWidth;
                const py = baseline - surface[i] * innerHeight;
                if (i === 0) {
                    ctx.moveTo(px, py);
                } else {
                    ctx.lineTo(px, py);
                }
            }
            // 两侧到底部闭合
            ctx.lineTo(x + border + innerWidth, y + border + innerHeight);
            ctx.lineTo(x + border, y + border + innerHeight);
            ctx.closePath();
            ctx.fillStyle = withAlpha(fillColor, 0.75);
            ctx.fill();

            // 液面高光线：把「这是一层液」画出来
            ctx.beginPath();
            for (let i = 0; i < BATTERY_SURFACE_SAMPLES; i++) {
                const u = i / (BATTERY_SURFACE_SAMPLES - 1);
                const px = x + border + u * innerWidth;
                const py = baseline - surface[i] * innerHeight;
                if (i === 0) {
                    ctx.moveTo(px, py);
                } else {
                    ctx.lineTo(px, py);
                }
            }
            ctx.strokeStyle = withAlpha(colors.text, 0.55);
            ctx.lineWidth = 1.2;
            ctx.stroke();
        },

        reset() {
            charge = 0;
            shake = 0;
            time = 0;
            lastTimestamp = 0;
        },
    };
}
