/**
 * 更新器用到的版本号归一化（纯逻辑，零依赖）。
 *
 * 背景：
 *   本项目的发版 tag 形如 `mf-v1.0.0-beta.6`（`mf-v` 前缀是为了避开
 *   上游仓库的 `v*` tag，避免 CI 触发冲突），而历史 tag 是 `v1.0.0-beta.x`，
 *   version.json 里则直接写 `1.0.0-beta.x`。三者前缀不一致。
 *
 *   若直接把 `mf-v1.0.0-beta.6` 交给 semver 比较库，会抛异常并被兜底成
 *   「不是更新」，导致应用内「检查更新」永远显示已是最新版本。
 */

/** 已知需要剥掉的 tag 前缀（按长度从长到短，避免前缀互相吃掉） */
const KNOWN_TAG_PREFIXES = ["mf-v", "mf-", "v"];

/** 形如 1.0.0 / 1.0.0-beta.6 / 1.0.0-beta.6+build.7 的版本串 */
const VERSION_PATTERN = /^\d+(\.\d+)*(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/**
 * 判断版本串是否形如 semver（可选的 v / mf-v 前缀）。
 *
 * 用于在把候选版本交给比较库之前先做一次便宜的过滤，
 * 避免非法值触发异常并被兜底成「不是更新」。
 */
export function looksLikeVersion(version: string): boolean {
    const normalized = normalizeVersion(version);
    return VERSION_PATTERN.test(normalized);
}

/**
 * 去掉版本号前的 tag 前缀，得到可被 semver 解析的版本串。
 *
 * 只有剥除后仍是合法版本形态时才真正剥除，避免把 `mf-v` 这类
 * 只有前缀没有版本号的字符串拆成 `v`。
 *
 * - `mf-v1.0.0-beta.6` -> `1.0.0-beta.6`
 * - `v1.0.0-beta.6`    -> `1.0.0-beta.6`
 * - `1.0.0-beta.6`     -> `1.0.0-beta.6`
 * - `mf-1.0.0`         -> `1.0.0`
 * - `mf-v`             -> `mf-v`（剥了就不是版本号了，保持原样）
 */
export function normalizeVersion(version: string): string {
    const trimmed = (version ?? "").trim();
    const lower = trimmed.toLowerCase();
    for (const prefix of KNOWN_TAG_PREFIXES) {
        if (!lower.startsWith(prefix) || trimmed.length <= prefix.length) {
            continue;
        }
        const candidate = trimmed.slice(prefix.length);
        if (VERSION_PATTERN.test(candidate)) {
            return candidate;
        }
    }
    return trimmed;
}
