# 搜索源补全与网易云去重设计

> 日期：2026-11-30
> 目标：把搜索页「专辑 / 作者 / 歌单」三个标签页的检索源补齐，
> 并去掉「网易热门」与「网易音乐」这对重复的网易云来源。

## 背景

用户在 iPhone 上用网页版时反馈三件事：

1. 竖屏播放条被底部 Tab 栏盖住（见 `2026-11-30-web-ios-pwa-design.md` 批次 11）；
2. 「音乐」标签页的检索源是全的（哔哩哔哩音乐 / 哔哩哔哩MV / 免费音乐聚合 /
   完整版搜索 / 网易热门 / 酷狗音乐 / 网易音乐 / QQ音乐），
   但「专辑 / 作者 / 歌单」三个标签页的源明显偏少；
3. 「网易热门」和「网易音乐」查的是同一份网易云数据，可以去掉一个。

## 检索源是怎么来的

搜索页的标签页来自插件声明的 `supportedSearchType`
（`src/shared/plugin-manager/renderer.ts` 的 `getSortedSearchablePlugins`）：

- 插件**没有** `search` 方法 → 不出现在任何标签页；
- 插件有 `search` 方法 → 按 `supportedSearchType` 决定出现在哪几个标签页。

所以「补检索源」= 让更多插件声明这些类型，**并且真的能返回可用结果**。

## 各平台的接口能力（实测）

| 平台 | 专辑 | 歌手 | 歌单 | 详情（曲目） | 备注 |
| --- | --- | --- | --- | --- | --- |
| 网易云官方 | ✅ `/api/search/get/web` type=10 | ✅ type=100 | ✅ type=1000 | ✅ `/api/album/<id>`、`/api/artist/<id>`、`/api/artist/albums/<id>`、`/api/playlist/detail` | 国内最准；海外被风控挡掉（`code=-462`） |
| QQ 音乐 | ✅ smartbox `album` 分区 | ✅ smartbox `singer` 分区 | ❌ 无歌单检索 | 专辑 ✅ `fcg_v8_album_info_cp`；歌手 ❌（v8 接口 404、musicu 要签名） | 只能用于专辑 |
| 酷狗 | ✅ `/api/v3/search/album` | ✅ `/api/v3/search/singer` | ✅ `/api/v3/search/special` | ✅ `/api/v3/album/song`、`/api/v3/singer/song`、`/api/v5/special/song` | 海外环境最完整的兜底 |
| 哔哩哔哩 | ❌ `code=-1200`（需鉴权） | ❌ 同上 | — | — | 补不了 |
| 免费音乐聚合 | ⚠️ Jamendo 搜索能返回 | ⚠️ 同上 | ❌ 免版权站点没有歌单体系 | ❌ 详情接口 404 / tracks 返回空 | 补了也是死链 |
| 把你的歌单带走 | — | — | ✅（本身就是歌单源） | — | 第三方插件，不改 |

## 方案

### 1. 完整版搜索（`deploy/plugins/full-track.js`）补三类检索

这个插件本来就是「网易云 → QQ → 酷狗」的跨源检索器，把它扩到三类非歌曲检索最自然：

- `supportedSearchType` 改为 `['music', 'album', 'artist', 'sheet']`；
- 检索顺序与歌曲一致：**网易云官方 → QQ 音乐 → 酷狗**，第一个有结果的来源说了算
  （避免同一个平台在列表里出现两遍）；
- 新增 `getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo`，
  按 id 前缀（`qq:` / `kg:`，纯数字是网易云）分发到对应平台的详情接口。

**详情方法不能省**：搜索结果点进去会跳到专辑页 / 歌手页 / 歌单页，
没有对应方法就是空页 —— 补了源却点不动，等于没补。

### 2. 酷狗音乐（`deploy/plugins/kugou-music.js`）补歌单

- `supportedSearchType` 增加 `sheet`；
- 新增 `getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo`，
  用酷狗的 `album/song`、`singer/song`、`special/song` 三个接口；
- 歌手头像要单独取（搜索只给 id 与名字），沿用已有的 `fetchSingerProfile`。

### 3. 网易热门 / 网易音乐去重

两个插件查的是同一份网易云数据（源码里本来就有旁证：
`src/renderer/core/smart-lyric/index.ts` 写着「热门歌单与音乐排行榜是同一份网易云歌单」），
但它们的方法集不重叠：

- 热门歌单提供 `getRecommendSheetTags` / `getRecommendSheetsByTag`
  （侧栏「热门歌单」页依赖）；
- 音乐排行榜提供 `getTopLists` / `getTopListDetail`（排行榜页依赖）。

直接删掉任何一个都会让对应页面失效。做法是**合并**：

- 把热门歌单的分类能力（`TAG_GROUPS` / `COMPOSITE_TAGS` / `PINNED_TAGS` /
  `fetchCompositeSheets` / `getRecommendSheetTags` / `getRecommendSheetsByTag`）
  并进 `music-chart.js`；
- `hot-sheets.js` 改造成**只负责播放的兼容壳**：删掉 `search` 方法
  （于是它不再出现在任何检索标签页），保留取链、取词、歌单 / 专辑详情与导入。

### 为什么保留兼容壳而不是直接删文件

`platform` 是**数据键**：老歌单里的歌曲记的是「热门歌单」，
插件一旦消失，这些条目就再也取不到音源（`callPluginMethod` 兜底按平台名找，
找不到就返回 null）。

兼容壳让「搜索页少一个重复源」与「历史条目照常能播」两件事同时成立。

### 4. 顺手修掉的显示 bug

歌手卡片读的是 `artistItem.name` 与 `artistItem.avatar`
（`src/renderer/components/ArtistItem/index.tsx`），
而几个插件只给了 `title` / `artwork` —— 歌手名字与头像是空的。
本次统一补上 `name` / `avatar`（旧的 `title` / `artwork` 也保留）。

## 改完之后各标签页的检索源

| 标签页 | 检索源 |
| --- | --- |
| 音乐 | 哔哩哔哩音乐、哔哩哔哩MV、免费音乐聚合、完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 专辑 | 完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 作者 | 完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 歌单 | 完整版搜索、酷狗音乐、网易音乐、把你的歌单带走 |
| 歌词 | 哔哩哔哩音乐、哔哩哔哩MV、酷狗音乐、网易音乐、QQ音乐、歌词聚合 |

## 验证

插件层（Node 直接加载插件，不经 webpack）：

- `full-track.js`：专辑 / 歌手 / 歌单各检 30 条，
  再进 `getAlbumInfo` / `getArtistWorks` / `getMusicSheetInfo` 验曲目；
- 把网易云域名换成不可达地址再跑一遍，验 QQ / 酷狗兜底通道；
- `kugou-music.js`：三类检索 + 三类详情；
- `music-chart.js`：合并进来的 `getRecommendSheetTags` / `getRecommendSheetsByTag`；
- `hot-sheets.js`：确认导出方法里**没有** `search`，但取链 / 取词 / 歌单详情仍可用。

应用层：搜索页的四个标签页逐个点开，确认源列表与上表一致。
