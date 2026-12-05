/**
 * 备份恢复的纯逻辑：输入校验与恢复计划构建。
 *
 * 背景：
 *   `BackupResume.resume` 过去直接 `JSON.parse` 后取 `dataObj.musicSheets`，
 *   没有做任何结构校验。设置页的 WebDAV 恢复路径拿到的内容
 *   完全来自远端文件 —— 一个被改过或格式不对的备份会让
 *   恢复流程在中途抛错，留下**半恢复状态**：
 *   前几张歌单已经建好、后几张没建，默认歌单被清空但新歌单没填上。
 *
 * 这��模块只做两件事，都不碰数据库：
 *   1. `parseBackupPayload` —— 校验备份结构，结构不对就抛
 *      `InvalidBackupPayloadError`（与既有的 `InvalidSheetBackupError` 同风格）；
 *   2. `buildResumePlan` —— 把校验过的备份换算成一份**恢复计划**，
 *      计划里明确标出「要建哪些歌单」「默认歌单怎么处理」
 *      「哪些歌曲是无效项」，由执行层负责原子地落地。
 *
 * 零依赖，方便 node:test 直接加载。
 */

/**
 * 备份结构不合法。
 *
 * 错误码固定为 INVALID_BACKUP_PAYLOAD，UI 层据此显示
 * 「不是有效的歌单备份文件」而不是把技术细节抛给用户。
 */
export class InvalidBackupPayloadError extends Error {
    readonly code = "INVALID_BACKUP_PAYLOAD";

    constructor(reason?: string) {
        super(reason ? `INVALID_BACKUP_PAYLOAD: ${reason}` : "INVALID_BACKUP_PAYLOAD");
        this.name = "InvalidBackupPayloadError";
    }
}

/** 一首歌的最小可用信息 */
export interface IBackupMusicItem {
    platform: string;
    id: string;
    [k: string]: any;
}

/** 备份里的一个歌单 */
export interface IBackupSheet {
    id?: string;
    title?: string;
    musicList?: any[];
    [k: string]: any;
}

/** 恢复计划里的一张歌单 */
export interface IResumeSheetPlan {
    /** 备份里的原始歌单 */
    source: IBackupSheet;
    /** 新建歌单的标题 */
    title: string;
    /** 要写入的歌曲（已剔除无效项） */
    musicList: IBackupMusicItem[];
    /** 被剔除的无效歌曲数量 */
    droppedCount: number;
}

/** 完整��恢复计划 */
export interface IResumePlan {
    /** 需要新建的歌单 */
    sheets: IResumeSheetPlan[];
    /** 默认歌单（「我喜欢」）的恢复计划；没有则为 null */
    defaultSheet: IResumeSheetPlan | null;
    /** 全部无效歌曲的总数 */
    totalDropped: number;
}

/**
 * 判断一个歌曲项是否有效。
 *
 * 必须同时有 platform 与 id —— 这两个字段是歌曲在库里的主键，
 * 缺任何一个都无法在 musicStore 里定位到它。
 */
export function isValidMusicItem(item: any): item is IBackupMusicItem {
    return Boolean(
        item &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            typeof item.platform === "string" &&
            item.platform.length > 0 &&
            typeof item.id === "string" &&
            item.id.length > 0,
    );
}

/**
 * 校验并解析备份数据。
 *
 * @param raw 备份内容：字符串（JSON）或已解析的对象
 * @returns 校验通过的备份歌单数组
 * @throws InvalidBackupPayloadError 结构不合法时
 */
export function parseBackupPayload(
    raw: string | Record<string, any>,
): IBackupSheet[] {
    let data: any;

    if (typeof raw === "string") {
        // 用码点判断并去掉开头的 UTF-8 BOM
        const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
        try {
            data = JSON.parse(text);
        } catch {
            throw new InvalidBackupPayloadError("不是合法的 JSON");
        }
    } else {
        data = raw;
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new InvalidBackupPayloadError("备份内容不是对象");
    }

    const sheets = data.musicSheets;
    if (!Array.isArray(sheets)) {
        throw new InvalidBackupPayloadError("缺少 musicSheets 数组");
    }

    for (const sheet of sheets) {
        if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) {
            throw new InvalidBackupPayloadError("歌单项不是对象");
        }
        if (sheet.title != null && typeof sheet.title !== "string") {
            throw new InvalidBackupPayloadError("歌单标题不是字符串");
        }
        if (sheet.musicList != null && !Array.isArray(sheet.musicList)) {
            throw new InvalidBackupPayloadError("歌单的 musicList 不是数组");
        }
    }

    return sheets as IBackupSheet[];
}

/**
 * 构建恢复计划。
 *
 * @param sheets 校验过的备份歌单
 * @param defaultSheetId 默认歌单（「我喜欢」）的 id
 * @returns 恢复计划
 */
export function buildResumePlan(
    sheets: IBackupSheet[],
    defaultSheetId: string,
): IResumePlan {
    const plans: IResumeSheetPlan[] = [];
    let defaultSheet: IResumeSheetPlan | null = null;
    let totalDropped = 0;

    for (const sheet of sheets) {
        const rawList = Array.isArray(sheet.musicList) ? sheet.musicList : [];
        const musicList = rawList.filter(isValidMusicItem);
        const droppedCount = rawList.length - musicList.length;
        totalDropped += droppedCount;

        const plan: IResumeSheetPlan = {
            source: sheet,
            title: normalizeSheetTitle(sheet.title),
            musicList,
            droppedCount,
        };

        // 默认歌单不新建同名副本，统一并入「我喜欢」
        if (sheet.id === defaultSheetId) {
            defaultSheet = plan;
            continue;
        }
        plans.push(plan);
    }

    return {
        sheets: plans,
        defaultSheet,
        totalDropped,
    };
}

/**
 * 规整歌单标题。
 *
 * 备份里没有标题（或标题是空串）时给个兜底名，
 * 否则建出来的歌单在侧边栏里会是一行空白。
 */
export function normalizeSheetTitle(title?: string): string {
    const trimmed = (title ?? "").trim();
    return trimmed.length > 0 ? trimmed : "导入的歌单";
}
