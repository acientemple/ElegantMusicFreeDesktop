/**
 * 万花筒（kaleido）的纯几何计算。
 *
 * 这个文件**刻意零依赖**：不 import 任何别名（`@/`、`@shared/`、`@renderer/`）、
 * 不碰 DOM 全局、不碰 Electron —— `node:test` 能直接加载它做单测
 * （配套 pure.test.ts）。
 *
 * 效果本体在 `../kaleido.ts`，它只负责「调这里的数学 + 画画」。
 */

import { clamp } from "../shared/pure.ts";

/** 镜像扇区数：6 路镜像是万花筒最经典的构型 */
export const KALEIDO_SECTORS = 6;

/** 单个扇区的张角（弧度） */
export const KALEIDO_SECTOR_ANGLE = (Math.PI * 2) / KALEIDO_SECTORS;

/** 一圈采样点的数量下限 */
const MIN_SAMPLES = 24;
/** 一圈采样点的数量上限 */
const MAX_SAMPLES = 160;

/**
 * 按画布尺寸决定一圈的采样点数。
 *
 * 采样点太少 → 花纹退化成折线；太多 → 白白烧 CPU。
 * 所以按画布短边来定，并夹在上下限之间。
 */
export function resolveKaleidoSamples(width: number, height: number): number {
    const shortSide = Math.min(width, height);
    if (!Number.isFinite(shortSide) || shortSide <= 0) {
        return MIN_SAMPLES;
    }
    return clamp(Math.round(shortSide / 4), MIN_SAMPLES, MAX_SAMPLES);
}

/**
 * 读波形上的一个点（线性插值 + 环绕），返回 -1..1。
 *
 * 位置可以是任意实数，超出数组长度会自动绕回 —— 这样采样点可以
 * 「转着圈」地取波形，不会出现接缝。
 */
export function readWaveform(waveform: Uint8Array, position: number): number {
    if (!waveform || waveform.length === 0) {
        return 0;
    }
    const length = waveform.length;
    const wrapped = ((position % length) + length) % length;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % length;
    const t = wrapped - i0;
    const a = (waveform[i0] - 128) / 128;
    const b = (waveform[i1] - 128) / 128;
    return a + (b - a) * t;
}

/**
 * 从波形里取一圈采样值（-1..1）。
 *
 * `phase` 是 0..1 的循环偏移：它随时间推进，于是整圈花纹绕着中心
 * 转起来，而不是整圈一起平移。
 */
export function sampleKaleidoWave(
    waveform: Uint8Array,
    count: number,
    phase = 0,
    out?: Float32Array,
): Float32Array {
    const values = out ?? new Float32Array(Math.max(0, count));
    if (count <= 0 || !waveform || waveform.length === 0) {
        return values;
    }
    const length = waveform.length;
    const start = phase * length;
    // 首尾重合 → 花纹闭合成一圈
    const step = length / Math.max(1, count - 1);
    for (let i = 0; i < count; i++) {
        values[i] = readWaveform(waveform, start + i * step);
    }
    return values;
}

/**
 * 由采样值算出每个采样点的半径系数（相对基础半径）。
 *
 * - 波形取绝对值 → 半径只往外张，不会缩回中心；
 * - `petalCount` > 0 时叠一层正弦褶皱，让边缘出现花瓣状的波纹；
 * - `pulse` 是节拍包络：节拍的一瞬间花瓣「炸开」。
 */
export function computeKaleidoRadii(
    samples: Float32Array,
    amplitude: number,
    pulse = 0,
    petalCount = 0,
    out?: Float32Array,
): Float32Array {
    const count = samples ? samples.length : 0;
    const radii = out ?? new Float32Array(count);
    // 节拍增益：整圈一起往外推
    const gain = 1 + Math.max(0, pulse) * 0.9;
    for (let i = 0; i < count; i++) {
        const magnitude = Math.abs(samples[i]);
        // 底半径保证花纹不会塌成一个点
        const base = 0.42 + magnitude * amplitude;
        const ripple =
            petalCount > 0
                ? 1 +
                  0.16 *
                      Math.cos(
                          petalCount *
                              (i / Math.max(1, count - 1)) *
                              Math.PI *
                              2,
                      )
                : 1;
        radii[i] = base * ripple * gain;
    }
    return radii;
}

/** 万花筒一帧的几何 */
export interface IKaleidoGeometry {
    /** 屏幕坐标：[x0, y0, x1, y1, ...]，长度 = 顶点数 × 2 */
    positions: Float32Array;
    /** 每个顶点的半径（像素） */
    radii: Float32Array;
    /** 每个顶点所属的扇区号 */
    sectorOf: Int32Array;
    /** 每扇区的采样点数 */
    samplesPerSector: number;
    /** 扇区数 */
    sectorCount: number;
    /** 顶点数 */
    vertexCount: number;
}

/** 计算几何的入参 */
export interface IKaleidoOptions {
    /** 波形数据 */
    waveform: Uint8Array;
    /** 画面中心 */
    centerX: number;
    /** 画面中心 */
    centerY: number;
    /** 基础半径（像素） */
    baseRadius: number;
    /** 半径摆动幅度（相对值） */
    amplitude: number;
    /** 每扇区的采样点数 */
    samples: number;
    /** 整体旋转角（弧度） */
    rotation?: number;
    /** 采样相位 0..1 */
    phase?: number;
    /** 节拍包络 0..1 */
    pulse?: number;
    /** 花瓣褶皱的圈数，0 = 不加 */
    petalCount?: number;
    /** 冲击推近系数：1 = 无冲击 */
    zoom?: number;
}

/**
 * 分配一份几何缓冲。
 *
 * 每帧重新 new Float32Array 会在 60fps 下制造可观的 GC 压力，
 * 所以缓冲由调用方持有、尺寸不变时复用。
 */
export function createKaleidoGeometry(
    sectorCount: number,
    samples: number,
): IKaleidoGeometry {
    const sectors = Math.max(1, Math.floor(sectorCount));
    const perSector = Math.max(2, Math.floor(samples));
    const vertexCount = sectors * perSector;
    return {
        positions: new Float32Array(vertexCount * 2),
        radii: new Float32Array(vertexCount),
        sectorOf: new Int32Array(vertexCount),
        samplesPerSector: perSector,
        sectorCount: sectors,
        vertexCount,
    };
}

/**
 * 把顶点算出来并写进几何缓冲（原地覆盖）。
 *
 * 一个扇区就是「一条从中心射出去、再绕回来的曲线」：
 * 角度在扇区内线性铺开，半径由波形决定。
 * 奇数扇区把角度**倒着**走，于是相邻扇区互为镜像，
 * 这正是万花筒镜片的对称方式。
 */
export function updateKaleidoGeometry(
    geometry: IKaleidoGeometry,
    options: IKaleidoOptions,
): IKaleidoGeometry {
    const { sectorCount, samplesPerSector: samples } = geometry;
    if (sectorCount < 1 || samples < 2) {
        return geometry;
    }

    const { positions, radii, sectorOf } = geometry;
    const wave = sampleKaleidoWave(
        options.waveform,
        samples,
        options.phase ?? 0,
    );
    const factors = computeKaleidoRadii(
        wave,
        options.amplitude,
        options.pulse ?? 0,
        options.petalCount ?? 0,
    );

    const sectorAngle = (Math.PI * 2) / sectorCount;
    const rotation = options.rotation ?? 0;
    const zoom = options.zoom ?? 1;

    for (let sector = 0; sector < sectorCount; sector++) {
        // 奇数扇区镜像：相邻扇区严丝合缝，这是万花筒对称的关键
        const mirrored = sector % 2 === 1;
        for (let i = 0; i < samples; i++) {
            const local = (i / (samples - 1)) * sectorAngle;
            const angle =
                rotation +
                sector * sectorAngle +
                (mirrored ? sectorAngle - local : local);
            const radius = options.baseRadius * factors[i] * zoom;
            const index = sector * samples + i;

            positions[index * 2] = options.centerX + Math.cos(angle) * radius;
            positions[index * 2 + 1] = options.centerY + Math.sin(angle) * radius;
            radii[index] = radius;
            sectorOf[index] = sector;
        }
    }

    return geometry;
}

/**
 * 一步到位：分配缓冲 + 填数据。
 *
 * 效果本体用的是「复用缓冲」的两段式接口，这个函数留给单测和一次性调用。
 */
export function computeKaleidoGeometry(options: IKaleidoOptions): IKaleidoGeometry {
    const geometry = createKaleidoGeometry(
        KALEIDO_SECTORS,
        Math.max(2, Math.floor(options.samples ?? 64)),
    );
    return updateKaleidoGeometry(geometry, options);
}
