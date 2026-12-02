/**
 * Windows 分发形态判定与更新路径选择（纯逻辑，零依赖）。
 *
 * MusicFree 在 Windows 上有两种分发形态，靠「exe 同级有没有 portable 目录」区分：
 * - 便携版：目录里有 portable/，启动时 userData 被重定向到 portable/userData；
 * - 安装版：setup.exe 装出来的，没有 portable/，userData 落在 %APPDATA%\MusicFree。
 *
 * 两种形态都能就地覆盖更新，但权限前提不同：
 * - 便携版目录是用户自己写的，永远不需要提权；
 * - 安装版默认装在 C:\Program Files，写不进去，必须提权（UAC）。
 *
 * 这个模块只做判定，不碰文件系统，方便单测。
 */

/** 分发形态 */
export type InstallMode = "portable" | "installed" | "unsupported";

export interface IInstallModeInput {
    /** app.isPackaged：开发态（npm start）没有真实安装目录 */
    packaged: boolean;
    /** process.platform */
    platform: string;
    /** exe 同级是否存在 portable 目录 */
    portableDirExists: boolean;
}

/**
 * 判定当前运行形态。
 * 只有「已打包 + Windows」才可能自动更新 —— 其他平台的覆盖安装尚未实现，
 * 应当退回「打开下载页」。
 */
export function resolveInstallMode(input: IInstallModeInput): InstallMode {
    if (!input.packaged) {
        return "unsupported";
    }
    if (input.platform !== "win32") {
        return "unsupported";
    }
    return input.portableDirExists ? "portable" : "installed";
}

/** 该形态下能否就地覆盖安装 */
export function isAutoInstallable(mode: InstallMode): boolean {
    return mode === "portable" || mode === "installed";
}

export interface IStagingInput {
    /** ProgramData 根目录（提权后仍可访问的公共位置） */
    programData: string;
    /** 当前用户临时目录 */
    tempDir: string;
    /** 本次更新的唯一标记 */
    stamp: string;
}

/**
 * 选暂存目录。
 *
 * 需要提权时不能放用户临时目录：UAC 提权后若换成另一个管理员账号，
 * 那个账号读不到原账号的 %LOCALAPPDATA%\Temp。ProgramData 是系统级公共目录，
 * 提权前后都读得到。
 */
export function resolveStagingRoot(
    input: IStagingInput,
    elevated: boolean,
): string {
    const name = `musicfree-update-${input.stamp}`;
    if (elevated) {
        return `${input.programData.replace(/[\\/]+$/, "")}\\MusicFree\\update\\${name}`;
    }
    return `${input.tempDir.replace(/[\\/]+$/, "")}\\${name}`;
}

/**
 * 提权后的暂存目录不可用时的退路。
 * 提权保持同一账号（Windows 管理员 + UAC 默认设置）时，
 * 用户临时目录反而是更稳的选择 —— 不依赖 ProgramData 的写权限。
 */
export function fallbackStagingRoot(input: IStagingInput): string {
    return `${input.tempDir.replace(/[\\/]+$/, "")}\\musicfree-update-${input.stamp}`;
}
