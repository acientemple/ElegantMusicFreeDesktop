# 实施计划：顶栏空白处双击跳到当前歌单的开头 / 结尾

> 日期：2026-12-01
> 设计文档：`docs/superpowers/specs/2026-12-01-header-sheet-jump-design.md`

## 1. 主进程：按增量移动窗口

- [x] `src/shared/window-drag/main.ts`：新增 `move-window` IPC。
- [x] `src/shared/window-drag/preload.ts`：暴露 `moveWindow(delta)`。
- [x] `src/shared/window-drag/renderer.ts`：导出 `moveWindow(delta)`，
      现取桥接模块（网页版 bridge 挂得晚，常量会取到 undefined）。
- [x] `src/web/bridge.ts`：补 `moveWindow` 桩。

## 2. 跳转模块

- [x] `src/renderer/core/sheet-jump/pure.ts`（零依赖）
  - `SheetJumpPosition`、`INITIAL_SHEET_JUMP_POSITION`；
  - `nextJumpPosition(current)`；
  - `isDragBeyondThreshold(dx, dy, threshold)`；
  - `isDoubleClick(prev, current, interval, distance)`。
- [x] `src/renderer/core/sheet-jump/index.ts`
  - `Store` 存 `{ position, route, nonce }`；
  - `requestSheetJump()` / `getNextSheetJumpPosition()` / `useSheetJumpTarget()`。

## 3. 顶栏空白处

- [x] `src/renderer/components/Header/index.tsx`
  - 新增 `.header-blank`：指针捕获 + 4px 阈值判定点击 / 拖动；
  - 拖动时按屏幕坐标增量调 `moveWindow`；
  - **双击**（间隔 500ms + 位移 8px）时 `requestSheetJump()`；
  - 单击不做事。
- [x] `src/renderer/components/Header/index.scss`
  - `.header-blank`：`flex: 1` 填满空隙，显式 `no-drag`。
- [x] `src/web/styles.scss`：移动端断点下 `.header-blank` 隐藏。

## 4. 列表响应

- [x] `src/renderer/components/MusicList/index.tsx`
  - 订阅跳转指令，按路由匹配当前列表；
  - `mountedNonceRef` + `handledNonceRef` 两个序号保证只跳一次。

## 5. 语言包

- [x] `res/lang/zh-CN.json`、`en-US.json`、`zh-TW.json`
  - 新增 `app_header.sheet_jump`。

## 6. 验证

- [x] `src/renderer/core/sheet-jump/pure.test.ts`：七条单测
- [x] `npm test`
- [x] `npx tsc --noEmit`
- [x] `npx eslint ./src --fix`
- [ ] 手动验收（桌面版：双击切换 + 拖动窗口）

## 7. 发布

- [x] 提交
- [ ] 推 GitHub + Gitee
