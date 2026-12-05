import MusicSheet from "../music-sheet";

import {
    buildResumePlan,
    parseBackupPayload,
} from "./pure";

/**
 * 恢复歌单。
 *
 * 过去的实现是「依次调 addSheet / addMusicToSheet / clearSheet」，
 * 有两个问题：
 *
 *  1. **没有输入校验** —— 直接 `JSON.parse` 后取 `dataObj.musicSheets`。
 *     设置页的 WebDAV 恢复路径拿到的内容完全来自远端文件，
 *     一个被改过或格式不对的备份会在中途抛错。
 *
 *  2. **不是事务性的** —— 每一步各自开一个事务，中途失败会留下
 *     半恢复状态：前几张歌单已经建好、后几张没建，
 *     默认歌单已经被清空但新歌单还没填上。
 *
 * 现在的流程：
 *   校验 → 构建恢复计划 → **原子应用**（单个事务 / 服务端补偿回滚）。
 *
 * @param data 备份内容：JSON 字符串或已解析的对象
 * @param overwrite 是否覆写现有歌单
 */
async function resume(data: string | Record<string, any>, overwrite?: boolean) {
    // 1. 校验结构 —— 不合法就直接抛，不碰数据库
    const sheets = parseBackupPayload(data);

    // 2. 构建恢复计划 —— 剔除无效歌曲项，决定默认歌单怎么处理
    const plan = buildResumePlan(sheets, MusicSheet.defaultSheet.id);

    // 3. 原子应用
    await MusicSheet.frontend.applyResumePlan(plan, { overwrite });
}

const BackupResume = {
    resume,
};
export default BackupResume;
