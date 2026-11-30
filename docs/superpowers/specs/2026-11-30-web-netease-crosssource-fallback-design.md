# 网易音乐跨源兜底与多源合并设计

> 日期：2026-11-30
> 目标：修掉网页版「网易音乐」歌单检索整栏空白的问题，
> 并让歌单 / 专辑 / 作者的结果来自多个平台而不是单一平台。

## 背景

用户反馈两条：

1. 桌面版搜索里「歌单」标签页的**网易音乐**源有很多结果，
   网页版里同一个源**一条结果都没有**；
2. 歌单结果栏里希望再加点源，比如 QQ音乐、酷我音乐。

桌面版能出结果、网页版不能，差别只在**出口 IP**：
桌面版跑在用户自己（境内）的机器上，网页版跑在 Render 的新加坡节点上。

## 根因：网易云检索按 IP 分级风控

网易云的 Web 检索接口（`/api/search/get`、`/api/cloudsearch/pc`、
`/api/search/pc`、`/api/search/get/web`）会按出口 IP 分级：

- 境内 IP：正常返回，`playlistCount` 几百到几千；
- 境外 IP：四个引擎**全部**返回 `code=-462`，`result` 直接为空。

`-462` 是「请求过于频繁 / 地域受限」的通用错误码。网页版服务端在新加坡，
所以歌单 / 专辑 / 作者三个标签页**同时**空白 —— 不是某一个引擎挂了，是整片被挡。

实测（从新加坡节点）：

```
/api/search/get/web?type=1000  -> { code: -462, msg: ... }
/api/cloudsearch/pc            -> { code: -462, msg: ... }
```

同一时刻从境内 IP 请求同样的接口，`type=1000` 返回 30 条歌单、`playlistCount=1000`。

**结论：只要「网易音乐」这个源只有网易云一条通道，网页版就一定会空。**
这不是重试能解决的问题，必须换一条通道。

## 哪些平台真的能按关键词搜歌单（穷举实测）

用户希望加的源，逐个验证：

| 平台 | 试过的接口 | 结果 |
| --- | --- | --- |
| 酷狗 | `/api/v3/search/special` | ✅ 按关键词过滤正常（`周杰伦`→113 条，`夜色钢琴曲`→21 条） |
| QQ 音乐 | `fcg_get_diss_by_tag.fcg`（+`w` 参数） | ❌ 参数被忽略，返回的是歌单广场（`sum=11614`，与关键词无关） |
| QQ 音乐 | `fcg_diss_by_tag.fcg` | ❌ 404 |
| QQ 音乐 | `musicu.fcg` → `music.dissSearch` | ❌ `code=500003 subcode=860100005`（模块未开放） |
| QQ 音乐 | `musicu.fcg` → `music.search.SearchCgiService/DoSearchForQQMusicDesktop` | ❌ `code=0` 但 `songlist.list` 恒为空数组 |
| QQ 音乐 | `smartbox_new.fcg`（`search_type=1008`） | ❌ 只回 album 分区，没有歌单分区 |
| QQ 音乐 | `client_search_cp`（`t=8/10/20/100/1008`） | ❌ 全部无歌单分区 |
| 酷我 | `www.kuwo.cn/api/www/search/playlistByKeyWord` 等 5 个路径 | ❌ 一律 `{"success":false,"message":"The request is illegal!"}`；带 cookie jar / 自造 `kw_token` / http / `api.kuwo.cn` / `m.kuwo.cn` 都试过 |
| 咪咕 | `music.mi.com` | ❌ 域名不存在（DNS 失败） |
| GD音乐台 | `music-api.gdstudio.xyz/api.php`（`types=songlist` / `source=wy|tx|kg|kw|mg`） | ❌ netease/tencent 通道 503，其余 source 不支持 |
| VKeys | `api.vkeys.cn/music/tencent/search` | ❌ 404 |
| Meting | `api.injahow.cn/meting/?type=search` | ❌ `{"error":"unknown type"}` |

另外试过「QQ 歌单广场 + 标题本地匹配」：拉 200 个最热歌单，
「周杰伦」命中 2 个，「摇滚」「钢琴」命中 0 个 —— 命中率太低，硬做只会给用户一堆噪声。

**结论：能按关键词搜歌单的平台只有网易云与酷狗两家。**
QQ音乐只有歌单广场（按分类浏览，没有关键词检索），
酷我接口被封锁，咪咕域名已下线。所以「把 QQ音乐 / 酷我音乐加成歌单检索源」这条路走不通。

## 方案

### 1. 「网易音乐」插件（`deploy/plugins/music-chart.js`）加酷狗兜底

插件的平台标识仍是 `音乐排行榜`（数据键，老歌单条目靠它取音源，不能改），
界面上显示 `displayName: '网易音乐'`。插件内部把网易云与酷狗两条通道打通：

**id 前缀分发**

| id 形态 | 含义 |
| --- | --- |
| 纯数字 | 网易云原生条目 |
| `kg:` 前缀 | 酷狗兜底通道的条目 |

`parseMediaId(id)` 把 id 拆成 `{ source: 'ne' | 'kg', nativeId }`，
后续的详情、取链、取词都按这个前缀分发。

**检索兜底**

`search()` 里网易云官方一个结果都没有时（境外 IP 被挡、或关键词确实没收录），
`album` / `artist` / `sheet` 三类退到酷狗：

- 酷狗歌单：`/api/v3/search/special`（`keyword` / `page` / `pagesize`）
- 酷狗专辑：`/api/v3/search/album`
- 酷狗歌手：`/api/v3/search/singer`

歌曲类型**不兜底**：歌曲检索另有「完整版搜索」这个多源插件，
这里再兜一遍只会和它重复。

**详情兜底**

`getMusicSheetInfo` / `getAlbumInfo` 按前缀分发到
酷狗的 `/api/v5/special/song` 与 `/api/v3/album/song`。

**取链兜底（两级）**

酷狗的 `playInfo`（`m.kugou.com/app/i/getSongInfo.php?cmd=playInfo`）
只认 hash，而且**免费曲才返回 `status=1`** —— 付费曲只会拿到 `status=0`。
酷狗热门歌单里大量是付费曲，所以还得有第二级：

1. 酷狗 `playInfo` → 拿 `url`（或 `backup_url[0]`）；
2. 拿不到（付费曲 / hash 失效）→ 按「歌名 + 歌手」去 QQ 音乐检索，
   用 `api.vkeys.cn/music/tencent/song/link` 换直链，
   匹配度要求与歌词兜底一致（`songMatchScore >= 4`，歌名与歌手都要对得上）。

实测「周杰伦出道26周年」歌单前 10 首：10/10 拿到直链，全部走 QQ 兜底。

**取词兜底**

`kg:` 条目直接走已有的 QQ 音乐 / LRCLIB 跨源取词
（网易云根本没有这首歌，不必再问它）。

**歌手头像**

酷狗歌手检索只给 `singername` + `singerid`，
头像与简介要用 `/api/v3/singer/info` 单独取，分批并发（每批 5 个）。

### 2. 酷狗歌单条目的字段修正

酷狗的 `/api/v3/search/special` 返回里：

- `specialname` 才是**歌单名**；
- `nickname` 是**创建者昵称**。

两个插件（`music-chart.js`、`full-track.js`）原先都写反了，
界面上显示出来的是「酷乐推荐」这种创建者名，而不是「周杰伦出道26周年」这种歌单名。
本轮一并修正。

### 3. 「完整版搜索」（`deploy/plugins/full-track.js`）改成多源合并

原先 `searchMedia` 是「第一个有结果的来源说了算」，
网易云有结果时酷狗的结果完全不出现；网易云被挡时才轮到酷狗。

改成**三个源并发跑、结果合并去重**：

- 网易云官方、QQ音乐（只有专辑）、酷狗各取一页；
- 三个源的 id 前缀不同（纯数字 / `qq:` / `kg:`），按 id 去重即可；
- 任一源被风控挡住，其它源照常出结果；
- `isEnd` 改成「所有源都没有下一页了」才算到底。

好处有两层：境内 IP 下歌单结果从 30 条变成 58 条（网易云 30 + 酷狗 28）；
境外 IP 下整栏不再空白。

### 4. 「网易音乐」这一栏怎么标明来源

两个插件的 `platform` 字段都是插件自己的平台标识（`音乐排行榜` / `完整版搜索`），
不是数据来源平台，所以歌单条目里不额外加来源标签 ——
「完整版搜索」的歌曲检索早就是多源合并的，也一直没有来源标签，保持一致。

## 海外出口取流的实测结论（重要）

检索能修好，取链是另一回事。网页服务端在 Render 新加坡节点，
**音源直链的获取和检索的可用性不是一回事**：

| 平台 | 检索（服务端直连） | 取链（服务端直连） |
| --- | --- | --- |
| 网易云 | ❌ `code=-462`（按 IP 分级风控） | ❌ 同上 |
| 酷狗 | ✅ `mobileservice.kugou.com` 正常 | ❌ `m.kugou.com/app/i/getSongInfo.php` 返回 `errcode=1002（您操作太频繁了）` |
| QQ 音乐 | ❌ `client_search_cp` 返回空 | ✅ `api.vkeys.cn` 正常 |

**最费解的一处**：同一个新加坡出口、同一个 URL、同一时刻，
**服务端自己的 `/api/proxy` 转发出去能拿到 `status=1` 与直链，
而插件自己用 axios / 原生 fetch 请求同一个 URL 只拿到 `errcode=1002`**。
逐项二分过请求头（UA / referer / accept / accept-encoding / connection /
accept-language / sec-fetch-*）、请求方式（axios 默认、`proxy: false`、
全 URL 字符串、`family: 4`、`maxRedirects: 0`、原生 fetch），
结果都一样；把请求间隔拉到 90 秒也复现，说明不是频控窗口。

**结论：这是酷狗对「像程序发出来的请求」的风控，服务端转发口的请求形状
恰好不在它的判定范围内。** 具体判定规则没有公开，也复现不出来。

所以插件侧的做法是：

1. 直连按几种常见请求姿势依次试（`axios` 默认 → `proxy: false` →
   浏览器形状的请求头 → 原生 `fetch`），谁先回 `status=1` 就用谁；
2. 全失败时，退回「按同名歌去 QQ 音乐取流」（QQ 的 `vkeys` 取链在海外是通的）；
3. 网页服务端场景再退一步：改走服务端自己的 `/api/proxy` 转发口。

第 3 步有个坑：**插件里的 `process.env` 不是真正的环境变量**，
宿主把 `env` 对象同时传给了 `process.env`（见 `src/shared/plugin-manager/main/plugin.ts`），
里面只有 `os / appVersion / lang / getUserVariables`。
所以端口不能从 `process.env.PORT` 读 —— 实测读出来是空串，
于是这条兜底一开始根本没触发。

做法是让服务端把自己的端口通过宿主通道交给插件：

- `src/server/index.ts`：`process.env.MUSICFREE_WEB_SERVER_PORT = String(port)`；
- `src/shared/plugin-manager/main/plugin.ts`：`env` 对象里多一个 `webServerPort`；
- 插件：`getEnv().webServerPort`（桌面版是空串，自动跳过这条路）。

**网页版的播放本来就依赖「桌面端中继」**（见 `src/server/relay.ts`）：
服务端取不到结果时，把插件调用转发给用户自己的桌面端执行 ——
桌面端在国内，网易云 / 酷狗全都正常。这是既有设计，不是本轮引入的。
本轮让**检索**不再依赖中继：歌单 / 专辑 / 作者三类在网页版服务端直接就能出结果。

## 改完之后各标签页的检索源

| 标签页 | 检索源 |
| --- | --- |
| 音乐 | 哔哩哔哩音乐、哔哩哔哩MV、免费音乐聚合、完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 专辑 | 完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 作者 | 完整版搜索、酷狗音乐、网易音乐、QQ音乐 |
| 歌单 | 完整版搜索、酷狗音乐、网易音乐、把你的歌单带走 |

歌单标签页的源数量没变（QQ音乐 / 酷我音乐确实没有歌单关键词检索），
但每个源**出得来的东西变多了**，而且不会再整栏空白。

## 验证

插件层（Node 直接加载插件，把 `API_HOST` 换成不可达域名模拟境外 IP）：

- `music-chart.js`：歌单 / 专辑 / 歌手各检 30 条，进 `getMusicSheetInfo` /
  `getAlbumInfo` 验曲目，`getMediaSource` 逐首验直链，`getLyric` 验取词；
- `full-track.js`：三类检索的来源分布（网易云 / 酷狗 / QQ 各多少条）。

服务端层（本地 `out/web-server` 起在 8788，走真实插件沙箱）：

- `/api/plugin/call` 调 `search` / `getMusicSheetInfo` / `getMediaSource` / `getLyric`；
- 音源直链经 `/api/proxy` 实拉，确认返回 `206` + `audio/mpeg`。
  代理白名单（`MUSICFREE_PROXY_ALLOWLIST`）已含 `kugou.com` 与 `qqmusic.qq.com`。
