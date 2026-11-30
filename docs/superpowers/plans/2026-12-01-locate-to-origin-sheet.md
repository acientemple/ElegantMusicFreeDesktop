# 实施计划：定位到「打开它的歌单」

> 日期：2026-12-01
> 设计文档：`docs/superpowers/specs/2026-12-01-locate-to-origin-sheet-design.md`

## 1. 来源歌单登记表

- [x] `src/renderer/core/music-locate/index.ts`
  - `markMusicOriginSheet(sheetId, musicItems)`：登记（单个或一批）；
  - `getMusicOriginSheet(musicItem)`：查；
  - `getTrackableSheetId(sheet)`：只有本地歌单才登记；
  - `Map` 上限 2000 条，超出丢最老的。

## 2. 登记时机

- [x] `src/renderer/components/MusicList/index.tsx`
  - 双击、行为为「替换队列」：整批登记（队列里每一首都来自这个歌单）；
  - 双击、行为为「追加」：只登记双击的那一首。
- [x] `src/renderer/components/MusicSheetlikeView/components/Body/index.tsx`
  - 「播放全部」：整批登记。

## 3. 定位时的挑选顺序

- [x] `src/renderer/core/music-locate/pure.ts`
  - 新增 `pickLocateSheetId(matched, originSheetId, defaultSheetId)`：
    1. 打开的歌单 → 2. 别的歌单里最近加入的 → 3. 只有「我喜欢」时才选「我喜欢」。
- [x] `src/renderer/core/music-locate/use-locate-music-in-sheet.ts`
  - 改用 `pickLocateSheetId()`。

## 4. 验证

- [x] `src/renderer/core/music-locate/pure.test.ts`：六条单测
- [x] `npm test`
- [x] `npx tsc --noEmit`
- [ ] 手动验收（桌面版）

## 5. 发布

- [ ] 提交
- [ ] 推 GitHub + Gitee
