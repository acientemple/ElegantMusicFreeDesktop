/**
 * 一键构建并部署便携版。
 *
 * 用法：
 *   npm run build:portable
 *   npm run build:portable -- --skip-checks
 *   npm run build:portable -- --target release/portable
 *
 * 流程：运行检查 → 清理可重建的 out 目录 → package → deploy → 产物校验。
 * 不提交、不推送，也不改动 portable/userData 用户数据。
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const skipChecks = args.includes("--skip-checks");
const targetArg = args.indexOf("--target");
if (targetArg >= 0 && !args[targetArg + 1]) {
    console.error("--target 后需要提供部署目录。");
    process.exit(1);
}
const target = path.resolve(repoRoot, targetArg >= 0 ? args[targetArg + 1] : "release/portable");
const outputDir = path.join(repoRoot, "out", "MusicFree-win32-x64");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function run(label, command, commandArgs, options = {}) {
    console.log(`\n=== ${label} ===`);
    const result = spawnSync(command, commandArgs, {
        cwd: repoRoot,
        stdio: "inherit",
        shell: false,
        ...options,
    });
    if (result.error || result.status !== 0) {
        throw new Error(`${label}失败：${result.error?.message || `退出码 ${result.status}`}`);
    }
}

function assertSafeOutput() {
    const expected = path.join(repoRoot, "out", "MusicFree-win32-x64");
    if (path.resolve(outputDir) !== expected || !outputDir.startsWith(`${path.resolve(repoRoot, "out")}${path.sep}`)) {
        throw new Error(`拒绝清理非预期目录：${outputDir}`);
    }
}

function checkRunningApp() {
    if (process.platform !== "win32") return;
    const result = spawnSync("tasklist", ["/FI", "IMAGENAME eq MusicFree.exe", "/FO", "CSV", "/NH"], {
        encoding: "utf8",
    });
    if (result.stdout && /"MusicFree\.exe"/i.test(result.stdout)) {
        throw new Error("MusicFree 正在运行，请先完全退出（包括托盘）再打包部署。");
    }
}

function verifyBuild() {
    const exe = path.join(outputDir, "MusicFree.exe");
    const bundle = path.join(outputDir, "resources", "app", ".webpack", "main", "index.js");
    if (!fs.existsSync(exe)) throw new Error(`构建产物缺少 ${exe}`);
    if (!fs.existsSync(bundle)) throw new Error(`构建产物缺少 ${bundle}`);
    console.log(`产物校验通过：${exe}`);
    console.log(`Bundle 更新时间：${fs.statSync(bundle).mtime.toLocaleString()}`);
}

try {
    assertSafeOutput();
    checkRunningApp();
    console.log(`项目：${repoRoot}`);
    console.log(`部署目标：${target}`);

    if (!skipChecks) {
        run("类型检查", npm, ["exec", "--", "tsc", "--noEmit"]);
        run("单元测试", npm, ["test"]);
        run("仓库约定检查", npm, ["run", "verify:conventions"]);
    } else {
        console.log("已跳过类型检查、测试与约定检查。");
    }

    // 只删除固定的可重建输出目录；部署目录与用户数据绝不在清理范围内。
    if (fs.existsSync(outputDir)) {
        console.log(`清理旧构建目录：${outputDir}`);
        fs.rmSync(outputDir, { recursive: true, force: true });
    }

    run("Electron 打包", npm, ["run", "package"]);
    verifyBuild();
    run("部署便携版", process.execPath, [path.join(__dirname, "deploy-portable.js"), target]);

    const deployedExe = path.join(target, "MusicFree.exe");
    if (!fs.existsSync(deployedExe)) throw new Error(`部署后缺少 ${deployedExe}`);
    console.log(`\n完成：${deployedExe}`);
    console.log("用户数据目录未清理；如需让改动生效，请重新启动便携版。");
} catch (error) {
    console.error(`\n[build:portable] ${error.message}`);
    process.exitCode = 1;
}
