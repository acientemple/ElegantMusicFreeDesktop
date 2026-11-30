# 实施计划：顶栏空白处跳到播放列表的开头 / 结尾

> 日期：2026-12-01
> 设计文档：`docs/superpowers/specs/2026-12-01-header-play-list-jump-design.md`

## 1. 主进程：按增量移动窗口

- [x] `src/shared/window-drag/main.ts`：新增 `move-window` IPC。
- [x] `src/shared/window-drag/preload.ts`：暴露 `moveWindow(delta)`。
- [x] `src/shared/window-drag/renderer.ts`：导出 `moveWindow(delta)`，
      现取桥接模块（网页版 bridge 挂得晚，常量会取到 undefined）。
- [x] `src/web/bridge.ts`：补 `moveWindow` 桩。

## 2. 跳转模块

- [x] `src/renderer/core/play-list-jump/pure.ts`（零依赖）
  - `PlayListJumpPosition`、`INITIAL_JUMP_POSITION`；
  - `nextJumpPosition(current)`；
  - `isDragBeyondThreshold(dx, dy, threshold)`。
- [x] `src/renderer/core/play-list-jump/index.ts`
  - `Store` 存 `{ position, nonce }`；
  - `requestPlayListJump()` / `getNextPlayListJumpPosition()` / `usePlayListJumpTarget()`。

## 3. 顶栏空白处

- [x] `src/renderer/components/Header/index.tsx`
  - 新增 `.header-blank`：指针捕获 + 4px 阈值判定点击 / 拖动；
  - 拖动时按屏幕坐标增量调 `moveWindow`；
  - 点击时 `requestPlayListJump()`，面板没开就 `showPanel("PlayList")`。
- [x] `src/renderer/components/Header/index.scss`
  - `.header-blank`：`flex: 1` 填满空隙，显式 `no-drag`。
- [x] `src/web/styles.scss`：移动端断点下 `.header-blank` 隐藏。

## 4. 队列面板

- [x] `src/renderer/components/Panel/templates/PlayList/index.tsx`
  - 改用 `@renderer/core/play-list-jump` 的指令；
  - 跳转指令优先于「滚到当前歌曲」；
  - 用 `nonce` 去重，队列变化不重复跳。

## 5. 语言包

- [x] `res/lang/zh-CN.json`、`en-US.json`、`zh-TW.json`
  - 新增 `app_header.play_list_jump`。

## 6. 验证

- [x] `src/renderer/core/play-list-jump/pure.test.ts`：四条单测
- [x] `npm test`
- [x] `npx tsc --noEmit`
- [x] `npx eslint ./src --fix`
- [ ] 手动验收（桌面版：点击切换 + 拖动窗口）

## 7. 发布

- [x] 提交
- [ ] 推 GitHub + Gitee
