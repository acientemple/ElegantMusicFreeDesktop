export interface IGlobalContext {
  /** 版本号 */
  appVersion: string;
  workersPath: {
    /** 下载器worker */
    downloader: string;
    /** 本地文件监听器worker */
    localFileWatcher: string;
    /** 用于备份文件的worker */
    db: string;
  };
  appPath: {
    userData: string;
    temp: string;
    downloads: string;
    res: string;
  };
  /**
   * 运行平台。
   *
   * 桌面版是 NodeJS.Platform（win32 / darwin / linux），
   * Web 版是 "web" —— 用来区分「只有桌面才有的能力」
   * （窗口控制、迷你模式、桌面歌词、本地音乐等）。
   */
  platform: NodeJS.Platform | "web";
}
