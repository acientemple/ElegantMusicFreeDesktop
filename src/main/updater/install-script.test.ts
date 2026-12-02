import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { installScript } from "./install-script.ts";

/**
 * installScript 是一段内联的 PowerShell 源码，藏在 TS 模板字符串里。
 * 模板字符串会吃掉反斜杠（\s 在 JS 里是「恒等转义」，结果是 s），
 * 一旦写错，PowerShell 收到的就是另一个正则 —— 而且不报错，只是悄悄不生效。
 *
 * 这里把生成出来的脚本文本当快照校验，挡住这类静默失配。
 */
describe("Windows 更新安装脚本", () => {
    it("引号辅助函数的正则保留反斜杠", () => {
        assert.ok(
            installScript.includes("$v -match '[\\s\"]'"),
            "Quote-Arg 的正则里的 \\s 被模板字符串吃掉了",
        );
        assert.ok(
            !installScript.includes("$v -match '[s\"]'"),
            "Quote-Arg 的正则里的 \\s 已被吃掉，PowerShell 会匹配字母 s 而不是空白",
        );
    });

    it("参数里的引号按 Windows 命令行规则转义", () => {
        assert.ok(installScript.includes("($v -replace '\"', '\\\"')"));
    });

    it("声明了提权参数并在非管理员时重跑自己", () => {
        assert.ok(installScript.includes("[int]$Elevate = 0"));
        assert.ok(installScript.includes("[string]$Cleanup = \"\""));
        assert.ok(installScript.includes("Test-Admin"));
        assert.ok(installScript.includes("-Verb RunAs"));
    });

    it("等待的是安装目录下的所有进程，不只是主进程", () => {
        assert.ok(installScript.includes("Get-AppProcesses"));
        assert.ok(installScript.includes("$_.Path.StartsWith($Target"));
    });

    it("先写结果再重启，避免新进程读不到安装结果", () => {
        const resultAt = installScript.indexOf("Write-Result \"success\"");
        const relaunchAt = installScript.indexOf("Start-Process -FilePath $exe");
        assert.ok(resultAt > 0 && relaunchAt > 0);
        assert.ok(
            resultAt < relaunchAt,
            "结果必须在重启之前落盘，否则新实例读不到状态",
        );
    });

    it("用 /E 而不是 /MIR，便携版的 portable 目录才不会被删", () => {
        // 只看真正执行的那条命令，别把注释里的 /MIR 也算进去
        const command = installScript
            .split("\n")
            .find((line) => line.includes("& robocopy"));
        assert.ok(command, "找不到 robocopy 调用");
        assert.ok(command.includes("/E /IS"), "robocopy 必须带 /E");
        assert.ok(
            !command.includes("/MIR"),
            "robocopy 带 /MIR 会删掉便携版的 portable 目录（用户数据）",
        );
    });

    it("清理暂存目录", () => {
        assert.ok(
            installScript.includes("$extractDir = Join-Path $Cleanup \"extract\""),
        );
    });
});
