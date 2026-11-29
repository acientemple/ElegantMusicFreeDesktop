/**
 * Web 版的「本地音乐」替身。
 *
 * 桌面版的本地音乐靠 chokidar 监听磁盘目录（`src/webworkers/local-file-watcher.ts`），
 * 那个 worker 依赖 Node 的 fs/path/chokidar，浏览器里跑不了。
 *
 * Web 版没有「本地磁盘音乐」这个概念，所以整个模块直接置空：
 * 由 webpack 的 `WebModuleReplacementPlugin` 把
 * `@/renderer/core/local-music` 指到这里。
 */

export default {
    setupLocalMusic(): void {
        // Web 版没有本地音乐
    },
    changeWatchPath(): void {
        // Web 版没有本地音乐
    },
};
