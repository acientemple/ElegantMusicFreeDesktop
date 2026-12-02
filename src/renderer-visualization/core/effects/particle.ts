import type { IVisualizationEffect } from "../types.ts";
import { shiftHue, withAlpha } from "../color.ts";
import { planEmitters, PARTICLE_EMITTER_COUNT } from "./particle/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

interface IParticle {
    x: number;
    y: number;
    vx: number;
    vy: number;
    /** 已存活时间（秒） */
    age: number;
    /** 总寿命（秒） */
    lifetime: number;
    /** 色相偏移（度） */
    hue: number;
    size: number;
}

/** 粒子上限 */
const MAX_PARTICLES = 300;
/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 48;
/** 重力（像素/秒²） */
const GRAVITY = 120;

/**
 * 粒子 —— 魔幻组：随旋律起伏的喷泉。
 *
 * 早先这个效果从底部**随机**位置发射随机方向的粒子 ——
 * 音乐只决定「发射多少颗」，往哪儿飞全看运气，
 * 于是粒子每次都从不同地方冒出来，看上去像在按自己的节奏动。
 *
 * 现在**发射口按频段在底部排开**：低频在左、高频在右，
 * 该频段有多响，喷口就喷多高、喷多久、喷多密。
 * 于是画面成了一道随旋律起伏的喷泉 ——
 * 鼓点砸在左边、音色变亮时喷泉往右倾。
 */
export function createParticleEffect(): IVisualizationEffect {
    let particles: IParticle[] = [];
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 上一帧时间戳（毫秒） */
    let lastTimestamp = 0;

    return {
        id: "particle",
        nameKey: "settings.visualization.effect.particle",

        render(ctx, size, frame, colors) {
            const now = typeof performance !== "undefined" ? performance.now() : 0;
            const dt =
                lastTimestamp > 0 && now > lastTimestamp
                    ? Math.min(0.05, (now - lastTimestamp) / 1000)
                    : 1 / 60;
            lastTimestamp = now;

            // ── 按频段规划发射口 ──
            if (frame.frequency && frame.frequency.length) {
                if (profile.length !== PROFILE_COLUMNS) {
                    profile = new Float32Array(PROFILE_COLUMNS);
                }
                sampleSpectrumProfile(frame.frequency, PROFILE_COLUMNS, profile);

                const emitters = planEmitters(
                    profile,
                    PARTICLE_EMITTER_COUNT,
                );
                for (const emitter of emitters) {
                    // 该频段有多响，就喷多少颗
                    const count = Math.max(
                        1,
                        Math.round(emitter.energy * 5 + frame.beat * 3),
                    );
                    for (let i = 0; i < count; i++) {
                        if (particles.length >= MAX_PARTICLES) {
                            particles.shift();
                        }
                        // 角度在喷口的扇形范围内抖动
                        const angle =
                            emitter.angle + (Math.random() - 0.5) * 0.5;
                        const speed =
                            emitter.speed * (0.75 + Math.random() * 0.5);
                        particles.push({
                            x: size.width * emitter.x,
                            y: size.height * 0.92,
                            vx: Math.cos(angle) * speed * 0.6,
                            vy: Math.sin(angle) * speed,
                            age: 0,
                            lifetime:
                                emitter.lifetime * (0.75 + Math.random() * 0.5),
                            // 色相跟着频段：低频偏暖、高频偏冷
                            hue: (emitter.x - 0.5) * 120 + (Math.random() - 0.5) * 24,
                            size: 1.5 + Math.random() * 2.5,
                        });
                    }
                }
            }

            // ── 推进 ──
            for (let i = particles.length - 1; i >= 0; i--) {
                const p = particles[i];
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.vy += GRAVITY * dt;
                p.vx *= 0.99;
                p.vy *= 0.99;
                p.age += dt;

                if (p.age >= p.lifetime) {
                    particles.splice(i, 1);
                    continue;
                }

                const life = 1 - p.age / p.lifetime;
                ctx.fillStyle = withAlpha(
                    shiftHue(colors.primary, p.hue),
                    Math.max(0, Math.min(1, life)) * 0.9,
                );
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.size * life, 0, Math.PI * 2);
                ctx.fill();
            }
        },

        reset() {
            particles = [];
            lastTimestamp = 0;
        },
    };
}
