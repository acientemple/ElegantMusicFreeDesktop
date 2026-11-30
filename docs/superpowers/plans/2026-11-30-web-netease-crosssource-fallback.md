# 网易音乐跨源兜底与多源合并 · 实施计划

> 对应设计：`docs/superpowers/specs/2026-11-30-web-netease-crosssource-fallback-design.md`
> 日期：2026-11-30

## 任务拆解

### T1 摸清「网页版网易音乐歌单为空」的根因

- [x] 对比桌面版与网页版的检索出口：桌面版境内 IP，网页版 Render 新加坡节点
- [x] 线上实测网易云四个检索引擎（`/api/search/get`、`/api/cloudsearch/pc`、
      `/api/search/pc`、`/api/search/get/web`），境外全部返回 `code=-462`
- [x] 确认不是 UI 渲染问题：网页版确实拿到了数据，渲染也是 30 条
- [x] 结论：网易云检索按 IP 分级风控，必须换通道而不是重试

### T2 穷举哪些平台能按关键词搜歌单

- [x] QQ 音乐 6 条路径（歌单广场 / `fcg_diss_by_tag` / `musicu` 两个模块 /
      `smartbox` / `client_search_cp` 四种 `t`）—— 全部没有歌单关键词检索
- [x] 酷我 5 条路径（带 cookie jar / 自造 `kw_token` / http / `api.kuwo.cn` /
      `m.kuwo.cn`）—— 一律 `The request is illegal!`
- [x] 咪咕 —— `music.mi.com` 域名不存在
- [x] 聚合源（GD音乐台 / VKeys / Meting）—— 无歌单检索能力
- [x] 「QQ 歌单广场 + 标题本地匹配」命中率实测（200 首里命中 2）—— 放弃
- [x] 结论：只有网易云与酷狗能按关键词搜歌单

### T3 「网易音乐」插件加酷狗兜底（`deploy/plugins/music-chart.js`）

- [x] 插件版本 1.3.0 → 1.5.0
- [x] 新增酷狗常量：`KG_SHEET_SEARCH_API` / `KG_SHEET_SONG_API` /
      `KG_ALBUM_SEARCH_API` / `KG_ALBUM_SONG_API` / `KG_SINGER_SEARCH_API` /
      `KG_SINGER_INFO_API` / `KG_PLAY_API` / `KG_ID_PREFIX`
- [x] `parseMediaId` 按 `kg:` 前缀分发
- [x] 条目映射：`toKgSheetItem` / `toKgAlbumItem` / `toKgMusicItem` / `toKgArtistItem`
- [x] `search()`：网易云空结果时三类退酷狗（歌曲类型不兜底）
- [x] `getMusicSheetInfo` / `getAlbumInfo` 按前缀分发到酷狗详情接口
- [x] `getMediaSource`：`kg:` → 酷狗 `playInfo`；失败再按歌名退 QQ `vkeys` 取流
- [x] `getLyric`：`kg:` → 直接走 QQ / LRCLIB 跨源取词
- [x] 歌手头像与简介：`/api/v3/singer/info` 分批并发补全
- [x] 修正酷狗歌单字段：`specialname` 是歌单名，`nickname` 是创建者

### T4 「完整版搜索」改成多源合并（`deploy/plugins/full-track.js`）

- [x] 插件版本 1.8.0 → 1.9.0
- [x] `searchMedia` 改成三源并发 + 合并去重，`isEnd` 按「所有源都没下一页」判定
- [x] 同样修正酷狗歌单的 `specialname` / `nickname` 字段

### T5 同步与验证

- [x] 同步到本地服务端数据目录 `C:\Users\<user>\.musicfree-web\musicfree-plugins\`
- [x] 同步到便携版运行时目录
      `release/portable/portable/userData/musicfree-plugins/`
- [x] 沙箱验证：把 `API_HOST` 换成不可达域名模拟境外 IP，三类检索 + 详情 + 取链 + 取词
- [x] 服务端验证：本地 `out/web-server`（8788）走真实插件沙箱调 `/api/plugin/call`
- [x] 音源直链经 `/api/proxy` 实拉，确认 `206` + `audio/mpeg`
- [x] `node --check` 两个插件
- [x] 提交 + 推送 GitHub（ssh 443）+ Gitee
- [x] Render 重新部署后线上校验

## 提交

1. `feat(plugin): fall back to kugou when netease search is blocked`
2. `feat(plugin): merge netease, qq and kugou in the full track media search`
3. `docs: record the netease cross source fallback design`

## 遗留

- 境外 IP 下网易云歌曲检索仍不可用（「网易音乐」这一栏的歌曲类型没有兜底）。
  这是有意为之：歌曲检索另有「完整版搜索」这个多源插件，重复兜底会让两个源
  搜出几乎一样的歌单。
- QQ音乐 / 酷我音乐仍进不了歌单检索源 —— 接口层面没有这个能力，
  不是实现取舍。
