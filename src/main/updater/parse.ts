import { compare } from "compare-versions";

import { normalizeVersion } from "./version/pure.ts";
import { parseDigest } from "./verify/pure.ts";

export { normalizeVersion } from "./version/pure.ts";

export interface IGithubAsset {
    name: string;
    browser_download_url: string;
    size: number;
    /**
     * GitHub 提供的资产摘要，形如 `sha256:12a44887...`。
     * 旧版资产或非 GitHub 来源可能没有这个字段。
     */
    digest?: string | null;
}

export interface IGithubRelease {
    tag_name: string;
    name: string;
    body: string;
    prerelease: boolean;
    draft: boolean;
    published_at: string;
    html_url: string;
    assets: IGithubAsset[];
}

export interface IUpdateCandidate {
    version: string;
    changeLog: string[];
    download: string[];
    prerelease?: boolean;
    releasePage?: string;
    assetName?: string;
    assetSize?: number;
    /**
     * 发布页声明的资产摘要（sha256 十六进制，不含算法前缀）。
     * 没有可信摘要时自动安装会被阻断 —— 宁可让用户手动更新，
     * 也不能跳过完整性校验。
     */
    assetDigest?: string;
    /** 发布页上给出的校验算法，目前只有 sha256 */
    assetDigestAlgorithm?: string;
}

/** 各平台可用的资产类型，按优先级排列 */
export const assetKindPriority: Record<string, string[]> = {
    "win32-x64": [
        "portable.zip",
        "setup.exe",
        "legacy-portable.zip",
        "legacy-setup.exe",
    ],
    "darwin-arm64": ["dmg"],
    "darwin-x64": ["dmg"],
    "linux-amd64": ["deb", "rpm"],
};

export function isNewerThan(candidate: string, current: string) {
    try {
        // compare-versions 依赖 semver，非法版本号会抛异常
        return compare(candidate, current, ">");
    } catch {
        return false;
    }
}

export function getPlatformToken(
    platform: string = process.platform,
    arch: string = process.arch,
) {
    if (platform === "win32" && arch === "x64") {
        return "win32-x64";
    }
    if (platform === "darwin" && arch === "arm64") {
        return "darwin-arm64";
    }
    if (platform === "darwin" && arch === "x64") {
        return "darwin-x64";
    }
    if (platform === "linux" && arch === "x64") {
        return "linux-amd64";
    }
    return null;
}

/**
 * 从资产名里切出类型 token。
 * MusicFree-1.0.0-win32-x64-portable.zip -> portable.zip
 * MusicFree-1.0.0-darwin-arm64.dmg -> dmg
 */
export function getAssetKind(name: string, platformToken: string) {
    const kinds = assetKindPriority[platformToken];
    if (!kinds) {
        return null;
    }
    const marker = `-${platformToken}`;
    const index = name.indexOf(marker);
    if (index < 0) {
        return null;
    }
    const rest = name.slice(index + marker.length);
    const token =
        rest.startsWith("-") || rest.startsWith(".") ? rest.slice(1) : "";
    return kinds.includes(token) ? token : null;
}

export function pickAsset(
    assets: IGithubAsset[],
    platformToken: string | null = getPlatformToken(),
) {
    if (!platformToken) {
        return null;
    }
    for (const kind of assetKindPriority[platformToken]) {
        const found = assets.find(
            (asset) => getAssetKind(asset.name, platformToken) === kind,
        );
        if (found) {
            return found;
        }
    }
    return null;
}

export function parseChangeLog(body: string) {
    if (!body) {
        return [];
    }
    return body
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .slice(0, 50);
}

/** 从 release 列表里挑出当前平台可用的候选 */
export function releaseToCandidate(
    release: IGithubRelease,
    platformToken: string | null = getPlatformToken(),
): IUpdateCandidate | null {
    const version = normalizeVersion(release.tag_name);
    if (!version) {
        return null;
    }
    const asset = pickAsset(release.assets ?? [], platformToken);
    if (!asset) {
        return null;
    }
    const digest = parseDigest(asset.digest);
    return {
        version,
        changeLog: parseChangeLog(release.body),
        download: [asset.browser_download_url],
        prerelease: release.prerelease,
        releasePage: release.html_url,
        assetName: asset.name,
        assetSize: asset.size,
        ...(digest
            ? {
                assetDigest: digest.hex,
                assetDigestAlgorithm: digest.algorithm,
            }
            : {}),
    };
}

/**
 * 候选的「完整度」评分，用于同版本时的取舍。
 *
 * 背景：更新源有两路 —— `version.json`（只有版本号、变更日志、Release 页面地址）
 * 与 GitHub Release API（有真实资产文件、文件名、大小、摘要）。
 * 两者版本号常常相同，`version.json` 又排在前面，
 * 若只按 semver 比大小，后者会被前者覆盖，
 * 结果是 `assetName` 为空 → 界面判为不可自动安装。
 */
export function scoreCandidate(candidate: IUpdateCandidate): number {
    let score = 0;
    if (candidate.assetName) {
        score += 2;
    }
    if (candidate.assetDigest) {
        score += 1;
    }
    return score;
}

/** 取比当前版本新的候选里 semver 最高的那个 */
export function selectBestCandidate(
    candidates: IUpdateCandidate[],
    currentVersion: string,
) {
    let best: IUpdateCandidate | null = null;
    for (const candidate of candidates) {
        if (!isNewerThan(candidate.version, currentVersion)) {
            continue;
        }
        if (!best || isNewerThan(candidate.version, best.version)) {
            best = candidate;
            continue;
        }
        // 版本相同：取完整度更高的那个（带资产与摘要的优先）
        if (
            !isNewerThan(best.version, candidate.version) &&
            scoreCandidate(candidate) > scoreCandidate(best)
        ) {
            best = candidate;
        }
    }
    return best;
}
