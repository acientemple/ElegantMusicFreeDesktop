import type { IVisualizationEffect } from "../types.ts";
import { withAlpha } from "../color.ts";
import {
    buildPolygonRadii,
    normalizeEnergy,
    polygonSidesFromEnergy,
    polygonVertexAngle,
} from "./geometry/pure.ts";
import { sampleSpectrumProfile } from "./shared/pure.ts";

/**
 * 几何多边形 —— 魔幻组：随旋律变形的旋转多边形。
 *
 * 早先这个效果的形态是**写死的**（永远 5 / 7 / 9 边），
 * 音乐只决定它转多快、涨多大 —— 于是换首曲子画面还是那几个多边形，
 * 只是转速变了，看上去就像「按自己的节奏在动」。
 *
 * 现在改成：**边数与每个顶点的半径都由频谱决定**。
 * 三层多边形分别吃低频 / 中频 / 高频：
 * 低频层边数少而粗壮（低音推动），高频层边数多而细碎（镲片与泛音），
 * 每个顶点的半径直接来自对应频段的能量分布 ——
 * 于是形状本身就是频谱的样子，旋律走到哪儿画面就变形到哪儿。
 */

interface ILayer {
    /** 这一层取频谱的哪一段：0 低 / 1 中 / 2 高 */
    band: number;
    /** 当前边数 */
    sides: number;
    /** 当前旋转角 */
    rotation: number;
    /** 基础半径占比 */
    radius: number;
    /** 颜色深浅 */
    depth: number;
    /** 顶点半径缓冲 */
    radii: Float32Array;
}

/** 频谱剖面的列数 */
const PROFILE_COLUMNS = 64;

export function createGeometryEffect(): IVisualizationEffect {
    const layers: ILayer[] = [
        {
            band: 0,
            sides: 5,
            rotation: 0,
            radius: 0.34,
            depth: 1,
            radii: new Float32Array(5),
        },
        {
            band: 1,
            sides: 7,
            rotation: 0.6,
            radius: 0.25,
            depth: 0.7,
            radii: new Float32Array(7),
        },
        {
            band: 2,
            sides: 9,
            rotation: 1.2,
            radius: 0.17,
            depth: 0.45,
            radii: new Float32Array(9),
        },
    ];
    let pulse = 0;
    /** 复用的频谱剖面 */
    let profile = new Float32Array(PROFILE_COLUMNS);
    /** 复用的剖面切片（每层取自己那一段） */
    let slice = new Float32Array(PROFILE_COLUMNS);

    /** 取频谱的某一段：0 低 / 1 中 / 2 高 */
    const bandSlice = (band: number): Float32Array => {
        const thirds: ReadonlyArray<readonly [number, number]> = [
            [0, 0.2],
            [0.2, 0.7],
            [0.7, 1],
        ];
        const range = thirds[band] ?? thirds[1];
        const from = Math.floor(PROFILE_COLUMNS * range[0]);
        const to = Math.max(from + 1, Math.floor(PROFILE_COLUMNS * range[1]));
        const length = to - from;
        if (slice.length !== length) {
            slice = new Float32Array(length);
        }
        slice.set(profile.subarray(from, to));
        return slice;
    };

    return {
        id: "geometry",
        nameKey: "settings.visualization.effect.geometry",

        render(ctx, size, frame, colors) {
            const frequency = frame.frequency;
            if (!frequency || frequency.length === 0) {
                return;
            }

            if (profile.length !== PROFILE_COLUMNS) {
                profile = new Float32Array(PROFILE_COLUMNS);
            }
            sampleSpectrumProfile(frequency, PROFILE_COLUMNS, profile);

            if (frame.beat > pulse) {
                pulse = frame.beat;
            }
            pulse *= 0.88;

            const cx = size.width / 2;
            const cy = size.height / 2;
            const base = Math.min(size.width, size.height);

            layers.forEach((layer, index) => {
                const band = bandSlice(layer.band);
                // 能量：这一段的峰值，决定边数与涨落幅度
                let energy = 0;
                for (let i = 0; i < band.length; i++) {
                    if (band[i] > energy) {
                        energy = band[i];
                    }
                }
                energy = normalizeEnergy(energy);

                // **边数跟着能量走**：形状的复杂度由音乐决定
                const sides = polygonSidesFromEnergy(energy);
                layer.sides = sides;
                if (layer.radii.length !== sides) {
                    layer.radii = new Float32Array(sides);
                }

                // 能量越强转得越快
                layer.rotation += 0.002 + energy * 0.018 * (index + 1);

                // **每个顶点的半径来自频谱**：形状本身就是频谱的样子
                buildPolygonRadii(
                    band,
                    sides,
                    base * layer.radius,
                    pulse,
                    layer.radii,
                );

                ctx.beginPath();
                for (let i = 0; i <= sides; i++) {
                    const vertex = i % sides;
                    const angle = polygonVertexAngle(
                        vertex,
                        sides,
                        layer.rotation,
                    );
                    const radius = layer.radii[vertex] ?? 0;
                    const x = cx + Math.cos(angle) * radius;
                    const y = cy + Math.sin(angle) * radius;
                    if (i === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.closePath();

                ctx.strokeStyle = withAlpha(
                    colors.primary,
                    0.85 * layer.depth + pulse * 0.15,
                );
                ctx.lineWidth = 1.5 + layer.depth * 1.5;
                ctx.stroke();

                ctx.fillStyle = withAlpha(
                    colors.primary,
                    0.08 * layer.depth + pulse * 0.06,
                );
                ctx.fill();
            });
        },

        reset() {
            pulse = 0;
            layers.forEach((layer) => {
                layer.rotation = 0;
            });
        },
    };
}
