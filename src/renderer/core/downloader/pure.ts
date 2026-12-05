/**
 * 下载器的判定逻辑（纯逻辑，零依赖）。
 *
 * 背景：
 *   `renderer/core/downloader` 有 909 行、**零测试覆盖**。
 *   下载失败、文件命名冲突、下到一半的文件被当成完整文件，
 *   都是用户直接能感知的问题。
 *
 * 抽到这里的是那几个「判定错了就出问题」的点：
 *   1. 文件名安全化 —— 歌名/歌手里有 `/ \ ? * " < > :` 会写盘失败
 *   2. 扩展名提取 —— 从音源 URL 里取文件后缀
 *   3. 并发上限钳制 —— 配置里的并发数要落在合理区间
 *   4. 完整性判定 —— 实际时长明显短于标称时长就不是完整音频
 *   5. 待下载项筛选 —— 已下载的、本地音乐、重复的都要排掉
 */

/** Windows 文件名非法字符 */
const ILLEGAL_FILE_NAME_CHARS = /[/\\?*"<>|:]/g;

/** 下载并发上限 */
export const DOWNLOAD_CONCURRENCY_LIMIT = 20;

/** 实际时长不足标称时长这个比例，就认为文件不完整 */
export const INCOMPLETE_RATIO = 0.5;

/**
 * 把歌名与歌手拼成安全的文件名（不含扩展名）。
 *
 * 非法字符一律换成下划线。Windows 上还要额外避开：
 * - 结尾的空格与点（`foo.` 会被系统悄悄去掉，变成 `foo`）
 * - 保留设备名（CON、PRN、AUX、NUL、COM1…）
 *
 * 歌名与歌手**分别**规整之后再拼接 ——
 * 否则 `CON` + `""` 会拼成 `CON-`，不再是设备名，
 * 而 `CON` 单独作为文件名时是会出问题的。
 *
 * @param title 歌名
 * @param artist 歌手
 */
export function buildDownloadFileName(
    title?: string | null,
    artist?: string | null,
): string {
    const safeTitle = sanitizeFileNamePart(title);
    const safeArtist = sanitizeFileNamePart(artist);

    let cleaned = `${safeTitle}-${safeArtist}`;

    // 结尾的点与空格：Windows 会悄悄去掉，导致实际文件名与预期不符
    cleaned = cleaned.replace(/[. ]+$/, "");

    // 保留设备名
    if (isReservedWindowsName(cleaned)) {
        cleaned = `_${cleaned}`;
    }

    return cleaned;
}

/**
 * 规整文件名的一段（歌名或歌手）。
 *
 * 非法字符换成下划线；结尾的点与空格去掉；
 * 整段是保留设备名时加前缀。
 */
export function sanitizeFileNamePart(part?: string | null): string {
    let cleaned = (part ?? "").replace(ILLEGAL_FILE_NAME_CHARS, "_");
    cleaned = cleaned.replace(/[. ]+$/, "");
    if (isReservedWindowsName(cleaned)) {
        cleaned = `_${cleaned}`;
    }
    return cleaned;
}

/**
 * 判断是不是 Windows 的保留设备名。
 *
 * CON、PRN、AUX、NUL、COM1–COM9、LPT1–LPT9 ——
 * 用这些名字建目录会失败（需要 `\\.\` 前缀才能访问）。
 *
 * 判定依据是**第一个点之前的完整名**，
 * 所以 `CON.txt` 是保留名，而 `CON-cert` 不是。
 */
export function isReservedWindowsName(name: string): boolean {
    const base = (name ?? "").split(".")[0].toUpperCase();
    if (
        base === "CON" ||
        base === "PRN" ||
        base === "AUX" ||
        base === "NUL"
    ) {
        return true;
    }
    return /^(COM|LPT)[1-9]$/.test(base);
}

/**
 * 从音源 URL 里提取文件扩展名。
 *
 * 取不到就用 `mp3` 兜底 —— 绝大多数音源是 mp3，
 * 猜错扩展名最多影响播放器识别，不影响下载本身。
 *
 * 实现上刻意**不用**原实现那条贪婪正则 `/.*\/.+\.([^./?#]+)/`：
 * 它会一路匹配到**最后一个**点，于是
 * `https://x.com/path/song`（没有扩展名）会匹配到域名里的点，
 * 把 `com` 当成扩展名 —— 下载下来的文件被命名成 `歌名.com`。
 * 这里改成先剥掉查询串与锚点，再看**最后一段路径**里有没有点。
 *
 * @param url 音源地址
 * @param fallback 兜底扩展名
 */
export function extractMediaExtension(
    url?: string | null,
    fallback = "mp3",
): string {
    if (!url) {
        return fallback;
    }

    // 去掉查询串与锚点
    const withoutQuery = url.split(/[?#]/)[0];

    // 取最后一段路径（没有斜杠时就是整串）
    const lastSegment = withoutQuery.split("/").pop() ?? "";

    // 最后一段里没有点 → 没有扩展名
    const dotIndex = lastSegment.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === lastSegment.length - 1) {
        return fallback;
    }

    const ext = lastSegment.slice(dotIndex + 1);
    // 扩展名里不能有路径分隔符与其它怪字符
    const cleaned = ext.replace(/[^a-zA-Z0-9]/g, "");
    return cleaned.length > 0 ? cleaned.toLowerCase() : fallback;
}

/**
 * 钳制下载并发数。
 *
 * - 非数字（配置里写了脏数据）→ 用默认值
 * - 小于 1 → 至少 1
 * - 大于上限 → 压到上限
 *
 * @param concurrency 配置里的并发数
 * @param fallback 配置无效时用的默认值
 */
export function clampDownloadConcurrency(
    concurrency: unknown,
    fallback = 5,
): number {
    const value = Number(concurrency);
    if (!isFinite(value) || isNaN(value)) {
        return fallback;
    }
    const int = Math.floor(value);
    if (int < 1) {
        return 1;
    }
    return Math.min(int, DOWNLOAD_CONCURRENCY_LIMIT);
}

/**
 * 判断下载下来的文件是不是完整的那首歌。
 *
 * @param actualDuration 实际量到的时长（秒），0 表示量不出来
 * @param declaredDuration 歌曲标称时长（秒）
 * @param ratio 低于标称时长的这个比例就算不完整
 * @returns true 表示文件可用；false 表示明显不完整
 */
export function isCompleteDownload(
    actualDuration: number,
    declaredDuration?: number | null,
    ratio = INCOMPLETE_RATIO,
): boolean {
    // 没有标称时长可比对 —— 没理由拦下来
    const declared = Number(declaredDuration ?? 0);
    if (!isFinite(declared) || declared <= 0) {
        return true;
    }
    // 量不出来（格式不支持、文件坏了）—— 不拦，交给播放时的检查兜底
    const actual = Number(actualDuration ?? 0);
    if (!isFinite(actual) || actual <= 0) {
        return true;
    }
    return actual >= declared * ratio;
}

/**
 * 判定一个下载项是否需要排队。
 *
 * 排掉三种：
 * - 已经下载过的
 * - 本地音乐（本地音乐没有「下载」这回事）
 * - 同一批里重复的（同一首歌出现两次只下一次）
 *
 * @param item 待判定项
 * @param ctx 上下文
 */
export function shouldQueueDownload(
    item: { platform?: string; id?: string } | null | undefined,
    ctx: {
        /** 该项是否已下载 */
        isDownloaded: (item: any) => boolean;
        /** 本地音乐的 platform 名 */
        localPlatform: string;
        /** 本批里已经排过的键 */
        queuedKeys: Set<string>;
    },
): boolean {
    if (!item) {
        return false;
    }
    // 本地音乐不下载
    if (item.platform === ctx.localPlatform) {
        return false;
    }
    // 已下载的不重复下
    if (ctx.isDownloaded(item)) {
        return false;
    }
    const key = `${item.platform}@${item.id}`;
    // 本批里重复的只下一次
    if (ctx.queuedKeys.has(key)) {
        return false;
    }
    ctx.queuedKeys.add(key);
    return true;
}

/**
 * 从下载 URL 里提取文件名的后缀部分（不含点）。
 *
 * 与 `extractMediaExtension` 的区别：这个不做合法性检查，
 * 只按「最后一个点之后」取，用于已经确定是文件名的场景。
 */
export function stripExtension(fileName: string): string {
    const idx = (fileName ?? "").lastIndexOf(".");
    if (idx <= 0) {
        return fileName ?? "";
    }
    return fileName.slice(0, idx);
}
