# 实施计划：远端歌单分页补齐 + 防回归护栏

> 日期：2026-12-01
> 设计文档：
> - `docs/superpowers/specs/2026-12-01-remote-sheet-pagination-jump-design.md`
> - `docs/architecture/feature-guardrails.md`

## 1. 判定逻辑（纯模块）

- [x] `src/renderer/core/sheet-jump/pure.ts`
  - `SheetLoadState = "loading" | "partial" | "complete"`；
  - `ISheetJumpDecision { shouldLoadMore, targetIndex }`；
  - `decideSheetJump(position, loadState, totalCount)`。
- [x] `src/renderer/core/sheet-jump/index.ts`
  - `toSheetLoadState(state?: RequestStateCode)` 做状态翻译；
  - re-export `decideSheetJump`。
- [x] `src/renderer/core/sheet-jump/pure.test.ts`：+5 条单测（共 12 条）。

## 2. 列表响应

- [x] `src/renderer/components/MusicList/index.tsx`
  - 跳转 effect 接入 `decideSheetJump`；
  - `partial` → 调 `onPageChange()` 补页，等数据到了重算；
  - `loadRequestCountRef`：补加载后长度没变 = 请求失败 → 停止重试，按现有内容跳；
  - effect deps 加 `state`。

## 3. 根因修复：滚动高度

- [x] `src/hooks/useVirtualList.ts`
  - `totalHeight` 从 `useState` + `useEffect` 改为 `useMemo` 派生
    （修掉「高度比数据晚一轮提交」导致滚到底被截断）；
  - 补 `useMemo` import。

## 4. 顺带修历史 bug

- [x] `src/renderer/pages/main-page/views/music-sheet-view/remote-sheet/hooks/usePluginSheetMusicList.ts`
  - `originalSheetItem?.platform ?? platform`：修 URL 打开远端歌单崩溃；
  - 换页判断改用路由的 platform/id：修「翻页永远停在第 1 页」。

## 5. 防回归护栏

- [x] `scripts/verify-conventions.js`（`npm run verify:conventions`）
  - 三语 key 集合一致；
  - 静态引用的 i18n key 三语齐全；
  - `pure.ts` 零依赖 + 必须有配套单测。
- [x] `scripts/verify-desktop-smoke.js`（`npm run verify:desktop`）
  - CDP 连桌面版，走真实鼠标事件断言双击跳转。
- [x] `docs/architecture/feature-guardrails.md`：三层防线 + 检查清单 + 已知盲区。
- [x] `package.json` 接上两个 npm script。
- [x] 脚本抓出并修掉两个历史 i18n key 拼写错误
  - `modal.serach_lyric_result_empty` → `modal.search_lyric_result_empty`；
  - `music_quality_super` → `media.music_quality_super`。

## 6. 验证

- [x] `npm test` → 127 通过
- [x] `npx tsc --noEmit` → 0 错误
- [x] `npx eslint ./src --fix` → 0 error
- [x] `node scripts/verify-conventions.js` → 通过（515 key / 4 个 pure 模块）
- [x] `npm run build:web` / `npm run build:web-server` → 成功
- [x] 线上实测：酷我远端歌单 177 首 → 补齐 4 页 → 落到第 177 首「反方向的钟」
- [x] 回归：本地歌单双击（首/尾）、播放队列面板滚到底
- [ ] 桌面版冒烟（需先 `npm run package`）

## 7. 发布

- [x] 提交
- [ ] `npm run package` + `npm run deploy:portable`
- [ ] `npm run verify:desktop`
- [ ] 推 GitHub + Gitee
