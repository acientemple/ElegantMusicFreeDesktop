/**
 * 离线审计驱动器 —— 跑全部 32 个效果。
 *
 * 用法：node --experimental-strip-types tmp/audit/run.mjs
 */
import { auditEffect } from "./stage.mjs";

const { effectIds, effectRegistry } = await import(
    new URL(
        "../../src/renderer-visualization/core/effects/index.ts",
        import.meta.url,
    ).href
);

console.log(`效果总数：${effectIds.length}\n`);
console.log(
    "音色=换频谱 强弱=换音量 节奏=换鼓点 音乐=三轴最大 自身=冻结后自己动",
);
console.log("");

const rows = [];
for (const id of effectIds) {
    const factory = effectRegistry[id];
    if (!factory) {
        console.log(`${id.padEnd(16)} 缺少工厂`);
        continue;
    }
    let r;
    try {
        r = auditEffect(factory);
    } catch (e) {
        console.log(`${id.padEnd(16)} 异常：${e.message}`);
        rows.push({ id, error: e.message });
        continue;
    }
    rows.push({ id, ...r });

    // ── 判定 ──
    //
    // 核心判据是**静音耦合度**：音乐停了，画面是不是也跟着停。
    // 这是用户那个问题（「跟音乐有没有关联，只是按自己的节奏在行动」）
    // 最直接的检验。
    //
    //   耦合度 ≈ 1  →  音乐一停画面就停，完全跟着音乐走
    //   耦合度 ≈ 0  →  音乐停了照样动，纯自转
    //
    // 辅以「音乐变了画面变不变」（R）：换了谱型画面若毫无反应，
    // 说明它对音乐细节不敏感（只跟音量/鼓点走也算一种缺陷）。
    const flag =
        r.reproduceError > 1e-6
            ? "不可复现⚠"
            : r.opsPerFrame === 0
              ? "无绘制"
              : r.coupling === null
                ? r.music > 1e-4
                    ? "完全随音乐"
                    : "无响应"
                : r.coupling >= 0.7 && r.music > 1e-3
                  ? "随音乐"
                  : r.coupling >= 0.35
                    ? "偏随音乐"
                    : "按自己节奏";
    console.log(
        `${id.padEnd(16)} 音色=${String(r.timbre).padEnd(8)}` +
            ` 强弱=${String(r.level).padEnd(8)}` +
            ` 节奏=${String(r.beat).padEnd(8)}` +
            ` 音乐=${String(r.music).padEnd(8)}` +
            ` 有音乐动=${String(r.selfMotion).padEnd(8)}` +
            ` 静音动=${String(r.silenceMotion).padEnd(8)}` +
            ` 耦合=${String(r.coupling ?? "-").padEnd(6)}` +
            ` ${flag}`,
    );
}

console.log("\n=== 汇总 ===");
const buckets = {};
for (const r of rows) {
    const k = r.error
        ? "异常"
        : r.reproduceError > 1e-6
          ? "不可复现"
          : r.opsPerFrame === 0
            ? "无绘制"
            : r.coupling === null
              ? r.music > 1e-4
                  ? "完全随音乐"
                  : "无响应"
              : r.coupling >= 0.7 && r.music > 1e-3
                ? "随音乐"
                : r.coupling >= 0.35
                  ? "偏随音乐"
                  : "按自己节奏";
    (buckets[k] ||= []).push(
        `${r.id}(耦合${r.coupling ?? "-"}/音色${r.timbre})`,
    );
}
for (const [k, list] of Object.entries(buckets)) {
    console.log(`\n${k}（${list.length}）：`);
    console.log("  " + list.join(", "));
}
