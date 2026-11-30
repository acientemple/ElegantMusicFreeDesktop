# 酷我歌单检索与 B 站兜底优先级设计

> 日期：2026-12-01
> 目标：搜索页的「歌单」标签页加上酷我来源；
> 自动换完整版时，B 站从「首选」降为「兜底」，优先用其它平台的音源。

## 背景

用户提了两件事：

1. 「自动完整版搜索替换中，请用哔哩哔哩兜底，优先考虑其它平台的音乐源。」
2. 「搜索结果中，歌单提取可以添加酷我和酷狗，
   参考 https://www.kugou.com/yy/html/search.html#searchType=special&searchKeyWord=...
   https://www.kuwo.cn/search/playlist?key=...」

第 2 件里的酷狗**已经有了**：`deploy/plugins/kugou-music.js` v1.5.0 的
`supportedSearchType` 是 `['music', 'album', 'artist', 'sheet', 'lyric']`，
歌单检索走 `mobileservice.kugou.com/api/v3/search/special`。
所以这次要补的是**酷我**。

第 1 件的背景：上一批（`2026-12-01-extra-fullversion-sources-and-fast-preview-detect-design.md`）
把 B 站接进了「找同一首歌的其他版本」，效果是每首片段歌都能找到完整版。
但 B 站是**音视频**平台 —— 拿到的是用户上传的视频里的音轨，
时长准、原唱判定也准，于是它在候选里几乎总是排第一：
`pickFullVersion()` 的排序是「原唱优先 → 时长最接近原曲 → 取长的」，
B 站候选三项都占优，于是永远轮不到网易云 / QQ / 酷狗的官方版本。

## 方案

### 1. B 站降级为兜底：做成通用机制

不写死「哔哩哔哩音乐」这个平台名 —— 以后别的源也可能变成兜底。
做法是让插件在候选条目上打一个标记：

- 插件的 `getMusicAlternatives` 返回的候选里加 `isFallback: true`；
- 应用侧 `pickFullVersion()` 排序时，**兜底源排在最后**。

排序顺序改成：

0. **兜底源排最后**（新增）
1. 原唱优先
2. 同为原唱时，时长最接近原曲声明时长的优先
3. 都差不多就取长的

第 0 条排在第 1 条**之前**：B 站的候选 `isOriginArtist` 常为 true，
如果排在原唱判定之后，就等于「是原唱的兜底源」照样压过
「不是原唱的正规源」，达不到「优先其它平台」的效果。

只有兜底源时照样能用它救场 —— 这正是「兜底」的意思：
网易云 / QQ / 酷狗都找不到完整版时，宁可用 B 站的上传版，
也不要让歌卡在 30 秒的试听片段上。

`IMusicItem` 允许任意扩展字段（`src/types/media.d.ts` 的
`[k: string | number | symbol]: any`），
`resetMediaItem()` 只改 `platform` 与内部数据键，标记不会被抹掉。

改动落在：

- `deploy/plugins/bilibili-music.js` v1.1.0 → v1.2.0：
  候选加 `isFallback: true`；
- `src/renderer/core/music-full-version/pure.ts`：
  `IVersionItem` 加 `isFallback`，`pickFullVersion()` 排序加第 0 条；
- `src/renderer/core/music-full-version/pure.test.ts`：补四条单测。

### 2. 酷我歌单检索：新增 `deploy/plugins/kuwo-music.js`

酷我的 Web 接口分两套，混用会踩坑：

| 网关 | 要不要 Secret | 上面的接口 |
| --- | --- | --- |
| `/api/www/**`、`/api/v1/**` | 要 | 歌单检索、歌单详情、单曲详情 |
| `/openapi/v1/**` | 不要 | 取链、歌词 |

#### Secret 是怎么来的

酷我 Web 站的 axios 拦截器会给 `/api/www` 与 `/api/v1` 开头的 URL
注入一个 `Secret` 头。算法（来自站点的混淆代码，已还原）：

1. 请求要带一个 cookie
   `Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=<值>`；
2. 拿 cookie 的**值**当明文、cookie 的**名**当盐，算出 `Secret`：
   - 盐的 charCode 连成一串数字，取其中 5 位当乘数 `r`，
     `ceil(盐长/2)` 当增量 `c`，`l = 2^31 - 1`；
   - 末尾附一段 8 位随机数 `d`，调度初值 `n = (r * n + c) % l`；
   - 明文逐字符 `charCode ^ floor(n / l * 255)`，每步更新 `n`；
   - 结果是每字符 2 位十六进制 + 8 位十六进制的随机后缀，共 72 位。
3. 老网关的每个请求都要同时带上 `Secret` 头与这个 cookie。

**cookie 的值不用去服务端取。** 服务端是照着请求里带的 cookie 复算 Secret
再比对的，并没有记住自己下发过哪些 cookie —— 自己随机编一个值配算出来的
Secret 一样能过（实测有效）。

这一点不是洁癖，是刚需：服务端下发 cookie 的是**网站首页**，而酷我站点页的
HTTPS 从境外节点连不通 —— 网页版部署在 Render 新加坡节点，实测
`https://www.kuwo.cn/`（站点页）连接失败、而
`https://www.kuwo.cn/api/**`（API）通。若插件依赖首页取 cookie，
网页版上的酷我源必然不可用。自己编 cookie 就只依赖 API 域名，境内境外都能用。

另外每个请求都要带一个一次性的 `reqId`（uuid v1 形如
`bd7f5a00-ece2-11f1-bb11-0d4f3c5c733`）：服务端把它当回放令牌，
同一个 reqId 重复用会被判非法。

#### 用到的接口

| 用途 | 接口 | 网关 |
| --- | --- | --- |
| 歌单检索 | `GET /api/www/search/searchPlayListBykeyWord?key=&pn=&rn=` | 老（要 Secret） |
| 歌单详情 | `GET /api/www/playlist/playListInfo?pid=&pn=&rn=` | 老（要 Secret） |
| 单曲详情 | `GET /api/www/music/musicInfo?mid=` | 老（要 Secret） |
| 取链 | `GET /openapi/v1/www/music/playUrl?mid=&type=music` | 新 |
| 歌词 | `GET /openapi/v1/www/lyric/getlyric?musicId=` | 新 |

踩过的坑：

- 接口名的大小写敏感：`searchPlayListBykeyWord` 的大写 `L` 不能写成
  `playlistByKeyWord`；
- `playListInfo` 也是大写 `L`，写成 `playlistInfo` 是 404；
- `openapi` 上**没有**歌单检索与歌单详情（`searchPlayListBykeyWord` 返回
  `total: "0"`，`playListInfo` 返回 `-404`），这两个必须走老网关；
- `openapi` 上的 `musicInfo` 是坏的（带 `mid` 也 500），
  单曲详情得走老网关的 `/api/www/music/musicInfo`；
- `openapi` 的部分字段是百分号编码的（歌名尤其明显），要解一次。

#### 两套网关的分工

| 网关 | 要不要 Secret | 覆盖的接口 |
| --- | --- | --- |
| `/api/www/**` | 要 | 歌单检索、歌单详情、单曲详情 |
| `/openapi/v1/**` | 不要 | 取链、歌词 |

新网关没有歌单相关接口（`searchPlayListBykeyWord` 返回 `total: "0"`，
`playListInfo` 返回 `-404`），所以这两个必须走老网关。

#### 插件能力

- `supportedSearchType: ['sheet']` —— 只提供歌单检索，先把「歌单」标签页补上，
  不去动「单曲 / 专辑 / 歌手」；
- `getMusicSheetInfo()` —— 分页取曲目；
- `getMediaSource()` —— 取直链，附带 `Referer`；
- `getLyric()` —— 逐字歌词；
- `importMusicSheet()` / `importMusicItem()` —— 支持
  `https://www.kuwo.cn/playlist_detail/<id>` 与
  `https://www.kuwo.cn/play_detail/<id>`。

酷我的热门歌单里大部分是会员曲，取链会被拒
（「该歌曲为付费内容，请下载酷我音乐客户端后付费收听」）。
这是酷我自己的付费墙，不是插件坏了 —— 曲目标记上 `isListenFee`，
免费的老歌 / 纯音乐 / 独立作品照常能播。

#### 为什么单独建插件，而不是塞进 `full-track.js`

`full-track.js` 是「网易云 → QQ → 酷狗」的**跨源检索器**，
它的歌单检索是「按 id 前缀分发到各平台的详情接口」。
酷我的详情接口要 Secret，签名逻辑与别的平台完全不同，
塞进去会让那个文件多出一整套酷我专属的鉴权代码。
而应用侧的 `PluginManager.getSupportedPlugin("getMusicAlternatives")`
本来就是多插件池，新增一个独立插件能自动出现在「歌单」标签页里，
桌面版与网页版同时生效。

## 改完之后各标签页的检索源

| 标签页 | 检索源 |
| --- | --- |
| 歌单 | 完整版搜索、**酷我音乐**、酷狗音乐、网易音乐、把你的歌单带走 |

## 验证

插件层（Node 直接加载插件）：

- `kuwo-music.js`：歌单检索 30 条、歌单详情翻页、取链真拉一次
  （`HTTP 206 audio/mpeg`）、歌词、导入单曲与歌单；
- `bilibili-music.js`：候选带上 `isFallback`。

应用层：

- `npm test` —— `pure.test.ts` 覆盖兜底源的排序；
- `npx tsc --noEmit`；
- 搜索页「歌单」标签页里出现「酷我音乐」，点进去能看到曲目并播放。
