/**
 * 网页版与服务端之间的歌单同步决策。
 *
 * 为什么要有这个模块：
 *
 * 服务端那份共享库在 Render 免费层**没有持久磁盘** —— 每次重新部署，
 * `/data` 都会被清空。而网页版的歌单存在浏览器的 IndexedDB 里，
 * 桌面版的歌单存在桌面端的 IndexedDB 里 —— **两边的数据都不会丢**，
 * 丢的只是服务端这个中转站。
 *
 * 所以同步的核心不是「怎么把服务端的数据存久一点」，而是
 * **「服务端空了以后怎么让它自己补回来」**：
 *
 * - 桌面端常开着 → 由它补推（它是主副本，overwrite）
 * - 桌面端不在线、只有手机在用 → 由网页版补推（merge）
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
    /** 把本地的歌单推回服务端（服务端是空的） */
    | "push"
    /** 什么都不用做 */
    | "none";

export interface ISyncDecisionInput {
    /** 服务端库里有没有东西 */
    serverEmpty: boolean;
    /** 服务端库的版本号（updatedAt）；空库时没有 */
    serverUpdatedAt: number | null;
    /** 本地记的「上次同步时的服务端版本号」；从没同步过是 null */
    lastSyncedUpdatedAt: number | null;
    /**
     * 服务端现在有没有连着桌面端。
     *
     * 有的话补推的事交给桌面端 —— 它是主副本，推的是最终版本。
     */
    desktopOnline: boolean;
    /** 本地有没有歌单可以推回去 */
    localHasData: boolean;
}

/**
 * 网页版启动时该跟服务端做什么。
 *
 * @param input 现状
 */
export function decideSyncAction(input: ISyncDecisionInput): SyncAction {
    if (input.serverEmpty) {
        // 服务端的库是空的（刚被重新部署清掉、或桌面版还没推过）
        if (input.desktopOnline) {
            // 桌面端在线：由它补推（主副本，推的是最终版本）。
            // 网页版不抢 —— 网页版的数据可能是旧的。
            return "none";
        }
        if (!input.localHasData) {
            // 本地也没有东西，推上去也是空的
            return "none";
        }
        // 桌面端不在线、只有手机在用 → 网页版把本地那份推回去
        return "push";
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
