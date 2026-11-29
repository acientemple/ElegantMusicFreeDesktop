/**
 * Web 版的「本地音乐列表」替身。
 *
 * 桌面版的这个 store 装着本地扫描出来的音乐，
 * 浏览器里没有本地磁盘，所以永远是个空列表。
 */

import Store from "@/common/store";

const localMusicListStore = new Store<Array<
    IMusic.IMusicItem & { $$localPath: string }
>>([]);

export default localMusicListStore;
