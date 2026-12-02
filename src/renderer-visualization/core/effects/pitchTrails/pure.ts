/**
 * 音高轨迹的纯计算。
 *
 * 零依赖（不 import 别名 / DOM / Electron），`node:test` 能直接加载。
 *
 * 把每一帧估出来的基频连成一条曲线，就是**旋律的走向**：
 * 上坡是上行、下坡是下行、突然折返是跳了个八度。
 * 估不出音高的帧留空（不连线），于是断点会告诉你「这里没唱准 / 是打击乐」。
 */

/** 轨迹最多保留多少个点 */
export const TRAIL_MAX_POINTS = 240;
/** 纵轴最低音高（Hz） */
export const TRAIL_MIN_PITCH = 55;
/** 纵轴最高音高（Hz） */
export const TRAIL_MAX_PITCH = 1200;

/** 音高轨迹 */
export interface IPitchTrail {
    /** 环形缓冲，0 表示「这一帧没有音高」 */
    pitches: Float32Array;
    /** 最新点写入的位置 */
    head: number;
    /** 已写入的点数 */
    count: number;
    /** 缓冲容量 */
    capacity: number;
}

/**
 * 建一条空轨迹。
 */
export function createPitchTrail(
    capacity = TRAIL_MAX_POINTS,
): IPitchTrail {
    const safeCapacity = Math.max(2, Math.floor(capacity));
    return {
        pitches: new Float32Array(safeCapacity),
        head: 0,
        count: 0,
        capacity: safeCapacity,
    };
}

/**
 * 写入一个音高。
 *
 * `pitch <= 0` 表示这一帧没估出音高，写 0 作为断点。
 */
export function pushPitch(trail: IPitchTrail, pitch: number): void {
    const value = Number.isFinite(pitch) && pitch > 0 ? pitch : 0;
    trail.pitches[trail.head] = value;
    trail.head = (trail.head + 1) % trail.capacity;
    if (trail.count < trail.capacity) {
        trail.count++;
    }
}

/**
 * 读第 `age` 个点（age=0 是最新，age 越大越旧）。
 */
export function readPitch(trail: IPitchTrail, age: number): number {
    if (age < 0 || age >= trail.count) {
        return 0;
    }
    const index = (trail.head - 1 - age + trail.capacity * 2) % trail.capacity;
    return trail.pitches[index];
}

/**
 * 音高 → 屏幕纵坐标。
 *
 * 音高是**指数关系**（一个八度 = 频率翻倍），所以纵轴要取对数，
 * 否则低音会全挤在底部、高音全飞在天上。
 *
 * @param pitch 音高（Hz）；<= 0 返回 -1 表示不画
 */
export function pitchToY(
    pitch: number,
    height: number,
    minPitch = TRAIL_MIN_PITCH,
    maxPitch = TRAIL_MAX_PITCH,
): number {
    if (!Number.isFinite(pitch) || pitch <= 0) {
        return -1;
    }
    const low = Math.max(1, minPitch);
    const high = Math.max(low + 1, maxPitch);
    const clamped = Math.max(low, Math.min(high, pitch));
    const ratio =
        Math.log(clamped / low) / Math.log(high / low);
    return height * (1 - ratio);
}

/**
 * 把音高换算成「八度内的位置」（0..1），用来标刻度。
 */
export function pitchToOctaveFraction(
    pitch: number,
    minPitch = TRAIL_MIN_PITCH,
    maxPitch = TRAIL_MAX_PITCH,
): number {
    if (!Number.isFinite(pitch) || pitch <= 0) {
        return 0;
    }
    const low = Math.max(1, minPitch);
    const high = Math.max(low + 1, maxPitch);
    const clamped = Math.max(low, Math.min(high, pitch));
    return Math.log(clamped / low) / Math.log(high / low);
}
