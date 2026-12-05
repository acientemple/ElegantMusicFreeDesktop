// 可视化窗口专用的精简 preload
//
// 与通用的 extension preload 的区别：不含 themepack / utils / electron-log
// 这些需要 Node 文件系统或更多能力的模块。
// 这个窗口只需要「配置 + i18n + 频谱帧通道 + 拖拽 + 缩放 + 全屏」几样。
// 窗口是 nodeIntegration:false + contextIsolation:true（比主窗口/歌词窗口更严格），
// 但 sandbox 仍只能为 false：preload bundle 被 asset-relocator 注入了 __dirname，
// 沙箱化后取不到会白屏，详见 src/main/window-manager/index.ts 创建可视化窗口处的注释。
import "@shared/global-context/preload";
import "@shared/i18n/preload";
import "@shared/app-config/preload";
import "@shared/message-bus/preload/extension";
import "@shared/window-drag/preload";
// 拖边缘缩放：主进程那边是通用实现（按 sender 找窗口），这里只要把桥暴露出来
import "@shared/window-resize/preload";
// 全屏 + 原生右键菜单
import "@shared/visualization-window/preload";
