/**
 * 「dispose 契约」的真实验证。
 *
 * 验证两件事：
 *   1. **重复注册不累积** —— 同一个回调对同一个命令注册两次，
 *      命令只会被处理一次（这是幂等的基础）；
 *   2. **off 之后真的不再触发** —— 解除订阅后发命令，回调不再被调用。
 *
 * 用的是 Web 版 `src/web/message-bus.ts` 的**真实实现**
 * （该文件不依赖 electron 与 DOM 浏览器全局，可直接在 Node 里加载）。
 *
 * 用法：node scripts/verify-dispose-contract.mjs
 */

import { messageBus } from "../src/web/message-bus.ts";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const results = [];
function record(name, pass, detail = "") {
    results.push({ name, pass: !!pass, detail });
}

/* ---------- 场景 1：重复注册同一回调不累积 ---------- */
{
    let hitCount = 0;
    const cb = () => {
        hitCount++;
    };

    messageBus.onCommand("SkipToNext", cb);
    messageBus.onCommand("SkipToNext", cb);
    messageBus.sendCommand("SkipToNext");

    record(
        "重复注册同一回调：命令只被处理一次",
        hitCount === 1,
        `实际处理 ${hitCount} 次`,
    );

    // 清理
    messageBus.offCommand("SkipToNext", cb);
}

/* ---------- 场景 2：off 之后不再触发 ---------- */
{
    let hitCount = 0;
    const cb = () => {
        hitCount++;
    };

    messageBus.onCommand("SkipToPrevious", cb);
    messageBus.sendCommand("SkipToPrevious");
    const afterFirst = hitCount;

    messageBus.offCommand("SkipToPrevious", cb);
    messageBus.sendCommand("SkipToPrevious");

    record(
        "off 之后不再触发",
        afterFirst === 1 && hitCount === 1,
        `注册后 ${afterFirst} 次，off 后共 ${hitCount} 次`,
    );
}

/* ---------- 场景 3：off 不影响其它回调 ---------- */
{
    let a = 0;
    let b = 0;
    const cbA = () => {
        a++;
    };
    const cbB = () => {
        b++;
    };

    messageBus.onCommand("ToggleMute", cbA);
    messageBus.onCommand("ToggleMute", cbB);
    messageBus.offCommand("ToggleMute", cbA);
    messageBus.sendCommand("ToggleMute");

    record(
        "off 只影响指定的回调",
        a === 0 && b === 1,
        `A=${a} B=${b}`,
    );

    messageBus.offCommand("ToggleMute", cbB);
}

/* ---------- 场景 4：重复 off 是安全的 ---------- */
{
    const cb = () => undefined;
    messageBus.onCommand("VolumeUp", cb);
    messageBus.offCommand("VolumeUp", cb);
    let threw = false;
    try {
        messageBus.offCommand("VolumeUp", cb);
        messageBus.offCommand("VolumeUp", cb);
    } catch {
        threw = true;
    }
    record("重复 off 不抛错", !threw);
}

/* ---------- 场景 5：off 一个从未注册过的回调不影响别人 ---------- */
{
    let hit = 0;
    const cb = () => {
        hit++;
    };
    messageBus.onCommand("SeekForward", cb);
    messageBus.offCommand("SeekForward", () => undefined);
    messageBus.sendCommand("SeekForward");
    record(
        "off 未注册的回调不会误伤已注册的",
        hit === 1,
        `实际 ${hit} 次`,
    );
    messageBus.offCommand("SeekForward", cb);
}

/* ---------- 场景 6：包装函数不能自递归 ---------- */
{
    // 这是一个真实踩过的坑：批量把 `messageBus.onCommand(` 替换成
    // `onCommand(` 时，连包装函数**自己内部**的那一行也被替换了，
    // 于是包装函数调用自己 → 无限递归 → 运行时栈溢出。
    //
    // tsc 与 eslint 都测不出来（类型完全正确），
    // 所以这里做一道静态防线。
    const commandsPath = path.join(
        repoRoot,
        "src/renderer/document/commands.ts",
    );
    const source = fs.readFileSync(commandsPath, "utf8");

    const checkSelfRecursion = (fnName, expectedCallee) => {
        const re = new RegExp(
            `function ${fnName}<[\\s\\S]*?\\n\\}`,
        );
        const matched = source.match(re);
        if (!matched) {
            return { ok: false, detail: "未找到函数定义" };
        }
        const firstCall = matched[0].match(
            /^\s*([A-Za-z_$][\w.$]*)\.(onCommand|on)\(/m,
        );
        if (!firstCall) {
            return { ok: false, detail: "函数体内未找到调用" };
        }
        if (firstCall[1] === fnName) {
            return { ok: false, detail: "自递归" };
        }
        if (firstCall[1] !== expectedCallee) {
            return {
                ok: false,
                detail: `调用的是 ${firstCall[1]}，期望 ${expectedCallee}`,
            };
        }
        return { ok: true, detail: `${firstCall[1]}.${firstCall[2]}` };
    };

    const cmdResult = checkSelfRecursion("onCommand", "messageBus");
    record(
        "onCommand 包装函数不自递归",
        cmdResult.ok,
        cmdResult.detail,
    );

    const evtResult = checkSelfRecursion("onPlayerEvent", "trackPlayer");
    record(
        "onPlayerEvent 包装函数不自递归",
        evtResult.ok,
        evtResult.detail,
    );
}

console.log("dispose 契约验证（Web 版 messageBus 真实实现）\n");
for (const r of results) {
    console.log(
        `${r.pass ? "  ✓" : "  ✗"} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`,
    );
}
const failed = results.filter((r) => !r.pass);
console.log(
    `\n${failed.length === 0 ? "✓ 全部通过" : `✗ ${failed.length} 项失败`}（共 ${results.length} 项）`,
);
process.exit(failed.length === 0 ? 0 : 1);