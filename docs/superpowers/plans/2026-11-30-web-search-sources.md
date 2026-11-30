# 搜索源补全与网易云去重实施计划

**Goal:** 补齐搜索页「专辑 / 作者 / 歌单」三个标签页的检索源，并去掉「网易热门 / 网易音乐」这对重复源。

**Architecture:** 检索源由插件声明的 `supportedSearchType` 决定；
「完整版搜索」插件按既有惯例扩到三类非歌曲检索（网易云官方 → QQ → 酷狗），
并补齐详情方法，让搜索结果点得进去。

**Spec:** `docs/superpowers/specs/2026-11-30-web-search-sources-design.md`

## Global Constraints

- **补源必须同时补详情方法**（`getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo`），
  否则点进去是空页。
- **`platform` 是数据键**：老歌单里的歌曲记的是「热门歌单」，
  插件消失会让这些条目取不到音源 —— 去重用「合并 + 兼容壳」，不直接删文件。
- **插件目录双份**：`deploy/plugins/` 是入库的副本（服务端镜像从这里取），
  运行时是便携版的 `release/portable/portable/userData/musicfree-plugins/`，改插件两边同步。
- **提交信息用英文 Conventional Commits**，一件事一个 commit；提交前跑 `npx tsc --noEmit` 与 `npm test`。

---

## 批次 1：竖屏播放条被底部 Tab 栏盖住 ✅

**做了什么**

- `src/renderer/app.scss`：`.app-container` 用 `height: 100dvh`（保留 `100vh` 兜底）。
- `src/web/styles.scss`：
  - 新增 `--appMobileMusicBarHeight: 56px`；
  - 窄屏下播放条改 `position: fixed`，`bottom: calc(Tab 栏 + 安全区)`，
    与同样 fixed 的 Tab 栏共用一套参照系；
  - `.app-container` / 详情页 / 侧滑面板的底部留白同步换成「播放条 + Tab 栏 + 安全区」。

**踩到的坑**

`100vh` 与可见视口差 69px（iPhone 竖屏 852 vs 783），
但本地 Chromium 复现不出来 —— 必须靠「把 app 容器高度强制成 852」来模拟，
再确认 fixed 的播放条仍然贴在 Tab 栏上方。

---

## 批次 2：完整版搜索补三类检索 ✅

**做了什么**（`deploy/plugins/full-track.js`，v1.7.0 → v1.8.0）

- `supportedSearchType`：`['music']` → `['music', 'album', 'artist', 'sheet']`；
- 新增检索通道：网易云官方 `/api/search/get/web`（type 10/100/1000）、
  QQ smartbox（album 分区）、酷狗 `/api/v3/search/{album,singer,special}`；
- 新增 `getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo`，
  按 id 前缀（`qq:` / `kg:`，纯数字是网易云）分发；
- 专辑 / 歌手 / 歌单的 id 沿用歌曲那套来源前缀，曲目里的歌曲 id 也就自动带上前缀，
  `getMediaSource` 不用改。

**踩到的坑**

- 网易云 `/api/artist/<id>` 的 `hotSongs` 与 `artist` **平级**，不在 `artist` 里面；
- 歌手的专辑要走另一个接口 `/api/artist/albums/<id>`，`/api/artist/<id>` 只给热门歌曲；
- QQ 的歌手歌曲列表接口已下线（v8 接口 404、`musicu.fcg` 要签名），
  所以 QQ 只用于专辑，歌手与歌单由网易云与酷狗承担。

---

## 批次 3：酷狗音乐补歌单与详情 ✅

**做了什么**（`deploy/plugins/kugou-music.js`，v1.4.0 → v1.5.0）

- `supportedSearchType` 增加 `sheet`；
- 新增 `getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo`，
  用 `album/song`、`singer/song`、`special/song` 三个接口；
- 酷狗详情接口里的歌曲只有 `filename`（"歌手 - 歌名"），没有 `songname`，要自己拆。

---

## 批次 4：网易热门 / 网易音乐去重 ✅

**做了什么**

- `deploy/plugins/music-chart.js`（v1.2.0 → v1.3.0）：
  并入热门歌单的分类能力（`getRecommendSheetTags` / `getRecommendSheetsByTag` 等）；
- `deploy/plugins/hot-sheets.js`（v1.2.0 → v1.3.0）：
  改成**只负责播放的兼容壳** —— 删掉 `search` 方法（于是不再出现在检索标签页），
  保留取链、取词、歌单 / 专辑详情与导入；
- 顺手修掉歌手卡片的名字 / 头像为空的问题（`name` / `avatar` 字段）。

---

## 批次 5：仓库与便携版的插件漂移修正 ✅

**做了什么**

发现 `deploy/plugins/` 里的三个插件（QQ音乐、酷狗音乐、哔哩哔哩MV）
比便携版运行目录里的**旧** —— 便携版有后来加的「伴奏候选 / 卡拉OK 伴唱」能力，
仓库副本没有。

处理方式：以便携版为准回填仓库（`deploy/plugins/` 重新成为源头），
再把本轮改动重做到新基线上，最后把 `deploy/plugins/` 同步回便携版运行目录。

**注意**：`release/portable/portable/` 是 gitignore 的（用户数据），
所以这些改动不进版本库，只影响本机运行。
