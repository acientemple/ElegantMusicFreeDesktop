import { app, ipcMain } from "electron";
import axios from "axios";
import fs from "fs/promises";
import originalFs from "fs";
import path from "path";
import os from "os";
import { spawn } from "child_process";
import { rimraf } from "rimraf";
import logger from "@shared/logger/main";
import AppConfig from "@shared/app-config/main";
import {
    appUpdateSources,
    githubReleaseApiBase,
    githubRequestHeaders,
} from "@/common/constant";
import { installScript } from "./install-script";
import {
    extractZip,
    isFile,
    locateAppRoot,
    removePortableDir,
} from "./extract";
import {
    IUpdateCandidate,
    IGithubRelease,
    normalizeVersion,
    releaseToCandidate,
    selectBestCandidate,
} from "./parse";
import {
    fallbackStagingRoot,
    InstallMode,
    isAutoInstallable,
    resolveInstallMode,
    resolveStagingRoot,
} from "./install-mode/pure";
import { IWindowManager } from "@/types/main/window-manager";

/** 更新前需要备份的 userData 内容 */
const backupItems = [
    "config.json",
    "databases",
    "app-database",
    "musicfree-plugins",
    "musicfree-themepacks",
    "blob_storage",
    "appData",
];

/** portable 模式下 <exe 目录>/portable 存在 */
function isPortableMode() {
    try {
        const portablePath = path.resolve(app.getPath("exe"), "../portable");
        return originalFs.statSync(portablePath).isDirectory();
    } catch {
        return false;
    }
}

/**
 * 当前分发形态。
 * 便携版与安装版都能就地覆盖更新：便携版目录是用户自己写的，
 * 安装版默认在 Program Files，需要提权。
 */
function detectInstallMode(): InstallMode {
    return resolveInstallMode({
        packaged: app.isPackaged,
        platform: process.platform,
        portableDirExists: isPortableMode(),
    });
}

/**
 * 目录是否可写（不实际落盘，只查 ACL）。
 * 安装版装在 C:\Program Files 时，普通令牌不可写 —— 这时更新必须提权。
 */
async function isWritable(dir: string) {
    try {
        await fs.access(dir, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

class Updater {
    private windowManager: IWindowManager;
    private downloadController: AbortController | null = null;
    private downloadedFilePath: string | null = null;
    /** 本次下载是否被用户主动取消 */
    private downloadCancelled = false;

    public setup(windowManager: IWindowManager) {
        this.windowManager = windowManager;

        ipcMain.handle("@shared/utils/check-update", () => this.checkUpdate());
        ipcMain.handle("@shared/updater/download", (_, payload) =>
            this.download(payload),
        );
        ipcMain.handle("@shared/updater/cancel-download", () =>
            this.cancelDownload(),
        );
        ipcMain.handle("@shared/updater/install", (_, payload) =>
            this.install(payload),
        );
        ipcMain.handle("@shared/updater/last-result", () =>
            this.readLastResult(),
        );
    }

    private sendProgress(progress: {
        percent: number;
        downloaded: number;
        total: number;
        speed: number;
    }) {
        this.windowManager.getAllWindows().forEach((window) => {
            window.webContents.send("@shared/updater/progress", progress);
        });
    }

    private sendStatus(status: string) {
        this.windowManager.getAllWindows().forEach((window) => {
            window.webContents.send("@shared/updater/status", status);
        });
    }

    private async fetchGithubReleases(): Promise<IGithubRelease[]> {
        const response = await axios.get(githubReleaseApiBase, {
            headers: githubRequestHeaders,
            timeout: 15000,
        });
        return Array.isArray(response.data) ? response.data : [];
    }

    /**
     * 跨所有更新源收集候选，取 semver 最高的一个。
     * releases/latest 拿不到预发布版本，所以必须列全部 releases。
     */
    private async checkUpdate(): Promise<ICommon.IUpdateInfo> {
        const currentVersion = app.getVersion();
        const includePrerelease = !!AppConfig.getConfig(
            "normal.checkPrerelease",
        );
        const updateInfo: ICommon.IUpdateInfo = {
            version: currentVersion,
        };

        const candidates: IUpdateCandidate[] = [];

        for (const source of appUpdateSources) {
            try {
                const rawInfo = (await axios.get(source)).data;
                if (rawInfo?.version) {
                    candidates.push({
                        version: normalizeVersion(rawInfo.version),
                        changeLog: Array.isArray(rawInfo.changeLog)
                            ? rawInfo.changeLog
                            : [],
                        download: Array.isArray(rawInfo.download)
                            ? rawInfo.download
                            : [],
                    });
                }
            } catch (e) {
                logger.logError(`检查更新源 ${source} 失败`, e);
            }
        }

        try {
            const releases = await this.fetchGithubReleases();
            for (const release of releases) {
                if (release.draft) {
                    continue;
                }
                if (release.prerelease && !includePrerelease) {
                    continue;
                }
                const candidate = releaseToCandidate(release);
                if (candidate) {
                    candidates.push(candidate);
                }
            }
        } catch (e) {
            logger.logError("获取 GitHub Release 列表失败", e);
        }

        const best = selectBestCandidate(candidates, currentVersion);

        if (best) {
            const mode = detectInstallMode();
            // 安装版装在 Program Files 时要提权，界面上得先告诉用户
            const needsAdmin =
                mode === "installed" &&
                !(await isWritable(path.dirname(app.getPath("exe"))));
            updateInfo.update = {
                ...best,
                installable: isAutoInstallable(mode) && !!best.assetName,
                needsAdmin,
            };
        }
        return updateInfo;
    }

    private async download(payload: {
        assetUrl: string;
        assetName: string;
    }) {
        const { assetUrl, assetName } = payload ?? ({} as any);
        if (!assetUrl || !assetName) {
            throw new Error("Invalid download payload");
        }

        const updatesDir = path.resolve(app.getPath("userData"), "updates");
        await fs.mkdir(updatesDir, { recursive: true });
        const filePath = path.resolve(updatesDir, assetName);
        this.downloadedFilePath = filePath;

        this.downloadController = new AbortController();
        this.downloadCancelled = false;
        const controller = this.downloadController;
        const startedAt = Date.now();
        let downloaded = 0;
        let lastNotify = 0;

        this.sendStatus("downloading");
        try {
            const response = await axios.get(assetUrl, {
                responseType: "stream",
                signal: controller.signal,
                timeout: 0,
                headers: {
                    "user-agent": githubRequestHeaders["user-agent"],
                },
            });
            const total = Number(response.headers["content-length"]) || 0;
            const writer = originalFs.createWriteStream(filePath);

            response.data.on("data", (chunk: Buffer) => {
                downloaded += chunk.length;
                const now = Date.now();
                if (now - lastNotify > 200) {
                    lastNotify = now;
                    const elapsed = (now - startedAt) / 1000;
                    this.sendProgress({
                        percent:
                            total > 0
                                ? Math.min(1, downloaded / total)
                                : 0,
                        downloaded,
                        total,
                        speed: elapsed > 0 ? downloaded / elapsed : 0,
                    });
                }
            });

            await new Promise<void>((resolve, reject) => {
                response.data.pipe(writer);
                writer.on("finish", resolve);
                writer.on("error", reject);
                response.data.on("error", reject);
                response.data.on("aborted", () =>
                    reject(new Error("Download aborted")),
                );
            });

            this.sendProgress({
                percent: 1,
                downloaded,
                total: total || downloaded,
                speed: 0,
            });
            this.sendStatus("ready");
            return { filePath };
        } catch (e) {
            // 用户主动取消不算失败，否则弹窗会误显示「更新失败」
            if (this.downloadCancelled) {
                throw e;
            }
            logger.logError("下载更新包失败", e);
            this.sendStatus("error");
            throw e;
        }
    }

    private async cancelDownload() {
        this.downloadCancelled = true;
        this.downloadController?.abort();
        this.downloadController = null;
        this.sendStatus("idle");
    }

    private async backupUserData(userDataDir: string, stamp: string) {
        const backupDir = path.resolve(userDataDir, "backups", stamp);
        await fs.mkdir(backupDir, { recursive: true });
        for (const item of backupItems) {
            const src = path.resolve(userDataDir, item);
            try {
                await fs.cp(src, path.resolve(backupDir, item), {
                    recursive: true,
                    force: true,
                    errorOnExist: false,
                });
            } catch (e) {
                logger.logError(`备份 ${item} 失败`, e);
            }
        }
        logger.logInfo(`用户数据已备份到 ${backupDir}`);
    }

    /**
     * 清理上次更新遗留的暂存目录。
     * helper 只删 extract 子目录，工作目录里还留着 install.ps1 自己。
     */
    private async cleanStaleWorkDirs() {
        const roots = [
            path.resolve(os.tmpdir()),
            path.resolve(
                process.env.ProgramData || "C:\\ProgramData",
                "MusicFree",
                "update",
            ),
        ];
        for (const root of roots) {
            let entries: string[] = [];
            try {
                entries = await fs.readdir(root);
            } catch {
                continue;
            }
            for (const name of entries) {
                if (!name.startsWith("musicfree-update-")) {
                    continue;
                }
                const dir = path.join(root, name);
                try {
                    await rimraf(dir);
                } catch (e) {
                    logger.logError(`清理暂存目录 ${dir} 失败`, e);
                }
            }
        }
    }

    private async install(payload: { version: string }) {
        const mode = detectInstallMode();
        if (!isAutoInstallable(mode)) {
            throw new Error("当前环境不支持自动安装");
        }
        const zipPath = this.downloadedFilePath;
        if (!zipPath || !(await isFile(zipPath))) {
            throw new Error("没有可安装的更新包");
        }

        this.sendStatus("installing");

        const targetDir = path.dirname(app.getPath("exe"));
        const userDataDir = app.getPath("userData");
        const updatesDir = path.resolve(userDataDir, "updates");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");

        await this.backupUserData(userDataDir, stamp);
        await this.cleanStaleWorkDirs();

        // 安装版装在 Program Files 时，普通令牌写不进去，必须提权。
        // 提权后如果换成了另一个管理员账号，它读不到当前用户的临时目录，
        // 所以暂存目录改放 ProgramData（系统级公共目录，提权前后都能读）。
        const elevate = !(await isWritable(targetDir));
        const stagingBase = {
            programData: process.env.ProgramData || "C:\\ProgramData",
            tempDir: os.tmpdir(),
            stamp,
        };
        let workDir = resolveStagingRoot(stagingBase, elevate);
        if (elevate) {
            try {
                await fs.mkdir(workDir, { recursive: true });
            } catch (e) {
                logger.logError("ProgramData 暂存目录不可用，退回用户临时目录", e);
                workDir = fallbackStagingRoot(stagingBase);
            }
        }

        // 解压到暂存目录，不能放在目标目录里面，否则 robocopy 会递归拷贝自己
        const stagingRoot = path.join(workDir, "extract");
        await fs.mkdir(stagingRoot, { recursive: true });
        await extractZip(zipPath, stagingRoot);
        const appRoot = await locateAppRoot(stagingRoot);

        // 压缩包自带的空 portable 目录会把安装版切成便携模式，必须删掉。
        // 便携版不受影响：robocopy 用 /E 不删目标目录里多出来的东西，
        // 它自己的 portable/ 目录会原样留着。
        await removePortableDir(appRoot);

        await fs.mkdir(updatesDir, { recursive: true });
        const scriptPath = path.join(workDir, "install.ps1");
        const logPath = path.resolve(updatesDir, `install-${stamp}.log`);
        const resultPath = path.resolve(updatesDir, "last-install-result.txt");
        await fs.mkdir(workDir, { recursive: true });
        await fs.writeFile(scriptPath, installScript, "utf-8");

        const child = spawn(
            "powershell.exe",
            [
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                scriptPath,
                "-AppPid",
                String(process.pid),
                "-Target",
                targetDir,
                "-Staging",
                appRoot,
                "-Log",
                logPath,
                "-Result",
                resultPath,
                "-Elevate",
                elevate ? "1" : "0",
                "-Cleanup",
                workDir,
            ],
            { detached: true, stdio: "ignore" },
        );
        child.unref();
        logger.logInfo(
            `更新安装器已启动: ${payload?.version ?? "?"} -> ${targetDir}` +
                ` (形态=${mode}, 提权=${elevate})`,
        );

        // 退出以释放 exe / dll 的文件锁，helper 会等进程消失后再替换
        setTimeout(() => app.exit(0), 300);
        return { ok: true, logPath };
    }

    private async readLastResult() {
        const resultPath = path.resolve(
            app.getPath("userData"),
            "updates",
            "last-install-result.txt",
        );
        try {
            const content = (await fs.readFile(resultPath, "utf-8")).trim();
            await rimraf(resultPath);
            return content;
        } catch {
            return null;
        }
    }
}

export default new Updater();
