# 托盘菜单桌面歌词开关 — 设计说明

日期：2026-12-05
状态：待实施

## 背景

`src/main/tray-manager/index.ts:240` 有一段被注释掉的 TODO，
原本打算在托盘菜单放「开/关桌面歌词」与「锁定/解锁桌面歌词」四项。
代码引用的 `getAppConfigPath` / `setLyricWindow` / `setDesktopLyricLock`
都是上游旧 API，当前仓库已不存在，所以一直没接上。

现在配置层与窗口层已有稳定接口，可以补齐。

## 目标

托盘菜单在「循环模式」与「其他操作」之间新增一组桌面歌词项：

- 未开启时显示「开启桌面歌词」，点击后打开歌词窗口
- 已开启时显示「关闭桌面歌词」，点击后关闭歌词窗口
- 未锁定时显示「锁定桌面歌词」，点击后锁定
- 已锁定时显示「解锁桌面歌词」，点击后解锁

配置变化后菜单要即时刷新（标签翻转）。

## 关键约束

### 1. 必须在主进程闭环，不能发命令给渲染进程

托盘在 `main` 进程。主窗口可能被关闭（用户关窗只留托盘），
此时 `messageBus.sendCommand("ToggleDesktopLyric")` 没有渲染进程消费。
因此直接调用：

- `windowManager.showLyricWindow()` — 内部会建窗、显示、写 `lyric.enableDesktopLyric = true`
- `windowManager.closeLyricWindow()` — 关窗、写 `false`
- `AppConfig.setConfig({ "lyric.lockLyric": next })` — 锁定状态由
  `src/main/index.ts` 的配置监听转成 `setIgnoreMouseEvents`

这三个方法都在主进程，主窗口关闭时照样可用。

### 2. 菜单刷新靠已有监听，不另建机制

`TrayManager.observedKey` 已包含 `lyric.enableDesktopLyric` 与 `lyric.lockLyric`，
配置变化会触发 `buildTrayMenu()`。不需要新增订阅。
注意 `showLyricWindow()` / `closeLyricWindow()` 自身会写配置，
所以点击后菜单会自动重建、标签翻转 —— 不要再手动重建一次。

### 3. i18n 文案已存在，不新增 key

`main.open_desktop_lyric` / `close_desktop_lyric` /
`lock_desktop_lyric` / `unlock_desktop_lyric`
在 zh-CN / en-US / zh-TW 三份语言文件里都有，直接用。

### 4. 判定逻辑抽纯模块

按 `docs/architecture/feature-guardrails.md` 的第一层防线，
「当前状态 → 该显示什么标签、下一步值是什么」抽成
`src/main/tray-manager/lyric-menu/pure.ts`，零依赖，配 `pure.test.ts`。
tray-manager 只负责把结果接到 Electron 菜单与窗口 API 上。

## 已核实不需修改的路径

核查时一度怀疑「锁定状态在重启后失效」，逐行读 `createLyricWindow()`
后确认不成立：`ready-to-show` 回调里已经读取 `lyric.lockLyric`，
锁定时调用 `setIgnoreMouseEvents(true, { forward: true })`；
运行中改配置则由 `src/main/index.ts` 的监听处理 true/false 两个方向。
创建与变更两条路径都完整，本次不改窗口管理器。

另外，歌词窗口关闭时点托盘的「锁定」是可行的：配置照常写入，
下次打开窗口时由上面的 `ready-to-show` 路径应用。

## 不做什么

- 不动 `ToggleDesktopLyric` 快捷键与底部歌词按钮的现有链路 ——
  它们走 `appWindowUtil.setLyricWindow()`，行为已验证，本次不改
- 不新增配置项
- 不涉及网络播放器 / Web 端

## 验收

1. `npm test` 全过（新增 pure 模块单测）
2. `npx tsc --noEmit` 无错误
3. `npm run verify:conventions` 通过
4. `npx eslint ./src --no-fix` 0 error
5. 静态核对：tray 菜单四项文案在三语文件都有；
   主进程调用点不依赖渲染进程
6. 真机冒烟（`npm run verify:desktop`）在可行时执行；
   托盘菜单需右键，CTP 脚本当前未覆盖，人工确认列在交付说明里
