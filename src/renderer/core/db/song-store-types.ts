/**
 * 歌曲数据的存储抽象。
 *
 * 桌面版的这些数据在浏览器的 IndexedDB（Dexie）里，Web 版改存服务端。
 * 两边实现同一个接口，用 webpack alias 切换（见 config/webpack.web.config.ts）：
 *
 * - 桌面版：`@renderer/core/db/song-store` -> `song-store.ts` -> `song-store-dexie.ts`
 * - Web 版：`@renderer/core/db/song-store` -> `song-store-http.ts`
 *
 * 接口单独放一个文件（只有类型），这样两套实现都能引用同一个定义，
 * 而 TS 的类型解析不受 webpack alias 影响。
 */

/** 一组以 (platform, id) 为主键的数据 */
export interface ISongCollection<T> {
    /** 全部取出来 */
    getAll(): Promise<T[]>;
    /** 写入（已存在则覆盖） */
    put(item: T): Promise<void>;
    /** 删除一条 */
    remove(platform: string, id: string): Promise<void>;
}

/** 歌曲本身 */
export interface ISongMusicStore {
    get(
        platform: string,
        id: string,
    ): Promise<IMusic.IMusicItem | undefined>;
    getMany(
        refs: { platform: string; id: string }[],
    ): Promise<(IMusic.IMusicItem | undefined)[]>;
    put(item: IMusic.IMusicItem): Promise<void>;
}

export interface ISongStore {
    /** 用户手动改过的标题/作者/专辑 */
    meta: ISongCollection<IMusic.IMusicMetaItem>;
    /** 用户挑定的 MV */
    mv: ISongCollection<IMusic.IMusicMvItem>;
    /** 校正过的时长 */
    duration: ISongCollection<IMusic.IMusicDurationItem>;
    /** 歌曲详情 */
    music: ISongMusicStore;
}
