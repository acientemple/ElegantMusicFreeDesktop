# 实施计划：酷我歌单检索与 B 站兜底优先级

> 日期：2026-12-01
> 设计文档：`docs/superpowers/specs/2026-12-01-kuwo-sheet-and-bilibili-fallback-design.md`

## 1. B 站降为兜底

- [x] `src/renderer/core/music-full-version/pure.ts`
  - `IVersionItem` 增加 `isFallback?: boolean | null`；
  - `pickFullVersion()` 的排序在最前面加「兜底源排最后」，
    位置在「原唱优先」之前 —— 否则「是原唱的兜底源」照样压过正规源。
- [x] `deploy/plugins/bilibili-music.js` v1.1.0 → v1.2.0
  - `getMusicAlternatives()` 的候选加 `isFallback: true`；
  - 注释里写清「B 站是兜底」的原因。
- [x] `src/renderer/core/music-full-version/pure.test.ts`
  - 兜底源排最后；
  - 原唱也盖不过「不是兜底」；
  - 只有兜底源时照样救场；
  - 兜底源之间仍按原唱与时长排序。

## 2. 酷我歌单检索

- [x] 新建 `deploy/plugins/kuwo-music.js`
  - `computeSecret()`：还原酷我 Web 的 Secret 算法；
  - `randomCookieValue()`：自己编鉴权 cookie —— 服务端只照 cookie 重算校验，
    不必去首页取（站点页在境外连不通，API 才通）；
  - `generateReqId()`：uuid v1；
  - `requestWithSecret()` / `requestOpenApi()`：两套网关各一个；
  - `search()`：歌单检索（老网关）；
  - `getMusicSheetInfo()`：歌单详情 + 分页；
  - `getMediaSource()`：取链（新网关）；
  - `getLyric()`：歌词（新网关）；
  - `importMusicItem()` / `importMusicSheet()`：导入。
- [x] 插件目录与运行目录两边同步：
  `deploy/plugins/` → `release/portable/portable/userData/musicfree-plugins/`。

## 3. 验证

- [x] `node --check deploy/plugins/kuwo-music.js`
- [x] 插件端到端：歌单检索 30 条 / 详情翻页 / 取链真拉（HTTP 206）/ 歌词 / 导入
- [x] `npm test` —— 109 通过
- [x] `npx tsc --noEmit` —— 0 错误

## 4. 发布

- [x] 提交（一个功能一个 commit）
- [x] 推 GitHub + Gitee
- [x] 网页版重新部署，线上确认「酷我音乐」出现在歌单检索源里
