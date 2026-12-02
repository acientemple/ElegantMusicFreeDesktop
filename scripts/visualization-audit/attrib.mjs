/**
 * 归因脚本：找出某个效果在「静音」时到底是哪一类指令在动。
 *
 * 用法：node --experimental-strip-types tmp/audit/attrib.mjs <effectId>
 */
import { RecordingContext, installClock, installDom, installSeededRandom, makeFrame } from "./stage.mjs";

const effectId = process.argv[2] ?? "neonTunnel";

const { effectIds, effectRegistry } = await import(
    new URL(
        "../../src/renderer-visualization/core/effects/index.ts",
        import.meta.url,
    ).href
);

if (!effectRegistry[effectId]) {
    console.log(`未知效果：${effectId}`);
    console.log("可用：" + effectIds.join(", "));
    process.exit(1);
}

const THEME = {
    primary: "#3b82f6",
    secondary: "#8b5cf6",
    background: "#000000",
    text: "#ffffff",
};

const size = { width: 960, height: 540 };
const frames = 60;
const frameMs = 1000 / 60;
const seed = 20261202;

const clock = installClock(1000);
const random = installSeededRandom(seed);
const sharedSink = [];
const dom = installDom(sharedSink);

const run = (opts) => {
    clock.set(1000);
    random.reset(seed);
    const effect = effectRegistry[effectId]();
    effect.reset?.();
    const sink = [];
    dom.setSink(sink);
    const ctx = new RecordingContext(sink, "main");
    effect.init?.(ctx, size);
    const perFrame = [];
    for (let i = 0; i < frames + 30; i++) {
        clock.advance(frameMs);
        dom.beginFrame();
        const before = sink.length;
        effect.render(
            ctx,
            size,
            makeFrame(opts.chord ?? null, opts.beat ?? 0, 0, opts.gain ?? 0),
            THEME,
        );
        if (i >= 30) {
            perFrame.push(sink.slice(before));
        }
    }
    return perFrame;
};

const silence = run({ chord: null, beat: 0, gain: 0 });

// 逐帧统计：哪一类指令的「桶键」在变，哪一类的数值在变
const typeStats = new Map();

for (let i = 1; i < silence.length; i++) {
    const a = silence[i - 1];
    const b = silence[i];
    const keyA = a.map((o) => `${o.t}|${o.s}`);
    const keyB = b.map((o) => `${o.t}|${o.s}`);
    const maxLen = Math.max(a.length, b.length);
    for (let j = 0; j < maxLen; j++) {
        const oa = a[j];
        const ob = b[j];
        const t = oa?.t ?? ob?.t ?? "?";
        let stat = typeStats.get(t);
        if (!stat) {
            stat = { count: 0, keyChanged: 0, numDelta: 0 };
            typeStats.set(t, stat);
        }
        stat.count++;
        if (!oa || !ob) {
            stat.keyChanged++;
            continue;
        }
        if (oa.s !== ob.s) {
            stat.keyChanged++;
        }
        const n = Math.min(oa.n.length, ob.n.length);
        for (let k = 0; k < n; k++) {
            const scale = Math.max(1, Math.abs(oa.n[k]), Math.abs(ob.n[k]));
            stat.numDelta += Math.abs(oa.n[k] - ob.n[k]) / scale;
        }
    }
}

console.log(`\n效果：${effectId}（静音组，逐帧对比）\n`);
console.log("指令类型".padEnd(22) + "出现次数".padEnd(12) + "样式键变了".padEnd(14) + "数值累计变化");
for (const [t, s] of [...typeStats.entries()].sort((x, y) => y[1].numDelta - x[1].numDelta)) {
    console.log(
        t.padEnd(22) +
            String(s.count).padEnd(12) +
            String(s.keyChanged).padEnd(14) +
            s.numDelta.toFixed(4),
    );
}

// 抽样：看看变化最大的指令长什么样
console.log("\n── 抽样：前 8 条数值变化最大的指令 ──");
const samples = [];
for (let i = 1; i < silence.length; i++) {
    const a = silence[i - 1];
    const b = silence[i];
    const maxLen = Math.min(a.length, b.length);
    for (let j = 0; j < maxLen; j++) {
        const oa = a[j];
        const ob = b[j];
        if (!oa || !ob) {
            continue;
        }
        let d = 0;
        const n = Math.min(oa.n.length, ob.n.length);
        for (let k = 0; k < n; k++) {
            const scale = Math.max(1, Math.abs(oa.n[k]), Math.abs(ob.n[k]));
            d += Math.abs(oa.n[k] - ob.n[k]) / scale;
        }
        samples.push({ d, oa, ob, frame: i });
    }
}
samples.sort((x, y) => y.d - x.d);
for (const s of samples.slice(0, 8)) {
    console.log(
        `帧${s.frame} Δ=${s.d.toFixed(4)} ${s.oa.t}  ${JSON.stringify(s.oa.n)} → ${JSON.stringify(s.ob.n)}`,
    );
    console.log(`      样式 ${String(s.oa.s).slice(0, 70)}`);
    console.log(`        → ${String(s.ob.s).slice(0, 70)}`);
}

dom.restore();
random.restore();
clock.restore();
