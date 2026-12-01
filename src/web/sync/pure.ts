/**
 * 网页版与服务端之间的歌单同步决策。
 *
 * 为什么要有这个模块：
 *
 * 服务端那份共享库在 Render 免费层**没有持久磁盘** —— 每次重新部署，
 * `/data` 都会被清空。而网页版的歌单存在浏览器的 IndexedDB 里。
 * 桌面版启动时会把自己那份推上去（落到空库 = 全量恢复），
 * 网页版只负责**读**：服务端比本地新就导入。
 *
 * 以前这里用的是一次性标记（导入过一次就再也不导了），
 * 结果是：桌面版后来推的新歌单永远进不了网页版。
 * 现在改成**按服务端的版本号判断** —— 服务端变过了就重新导入。
 *
 * 零依赖纯模块：判定逻辑要能被 node:test 直接加载。
 */

/** 该做什么 */
export type SyncAction =
    /** 把服务端的歌单导入到本地 */
    | "import"
    /** 什么都不用做 */
    | "none";

export interface ISyncDecisionInput {
    /** 服务端库里有没有东西 */
    serverEmpty: boolean;
    /** 服务端库的版本号（updatedAt）；空库时没有 */
    serverUpdatedAt: number | null;
    /** 本地记的「上次同步时的服务端版本号」；从没同步过是 null */
    lastSyncedUpdatedAt: number | null;
}

/**
 * 网页版启动时该跟服务端做什么。
 *
 * 网页版**只读不写**服务端：
 * 写权限留给桌面版（它是主副本）。
 * 原因有两个：
 * - `/api/library/import` 是公开接口，任何人打开网页版都能往里写；
 * - 服务端对已有歌单是「merge 语义」（服务端版本优先），
 *   谁先写谁定调 —— 网页版的旧数据可能比桌面版的新，
 *   先写进去反而会把桌面版的更新挡住。
 *
 * @param input 现状
 */
export function decideSyncAction(input: ISyncDecisionInput): SyncAction {
    if (input.serverEmpty) {
        // 服务端没东西，导了也是空。桌面版启动时会把它推上来。
        return "none";
    }
    if (input.serverUpdatedAt === null) {
        // 拿不到版本号就保守导入一次，总比不导强
        return "import";
    }
    if (input.lastSyncedUpdatedAt === input.serverUpdatedAt) {
        // 服务端自上次同步以来没变过，不用重复导入
        return "none";
    }
    // 服务端更新过了 → 导入
    return "import";
}
