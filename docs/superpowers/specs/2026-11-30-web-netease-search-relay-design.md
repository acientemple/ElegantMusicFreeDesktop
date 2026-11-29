# 网页版完整版搜索的独立通路设计（多源方案）

> 日期：2026-11-30（2026-11-30 晚间修订：实测推翻初版「GD音乐台聚合」方案）
> 问题：网页版部署在海外，网易云的**搜索接口**与**取链接口**对境外 IP 被拦，
> 「搜索完整播放版本」只剩 QQ 音乐一个来源；而桌面端中继方案要求用户必须开着桌面版，
> 等于让服务器平台失去意义。

## 一、用户提出的三个质疑与结论

### 质疑 1：「前面很多歌曲可以播放，突然被风控了？」

**不是突然风控，是一直如此 —— 之前能播的那些歌根本不走网易云。**

2026-11-30 实测（服务器 = Render 新加坡节点，本机 = 国内 IP）：

| 路径 | 本机（国内 IP） | 服务器（新加坡 IP） |
| --- | --- | --- |
| 网易云 `/api/search/*`（4 个引擎） | 正常返回 | **`code=-462`** |
| 网易云 `/api/song/detail` | 正常 | **正常**（含 `duration`、`artwork`） |
| 网易云 `/api/song/lyric` | 正常 | **正常**（实测返回完整歌词） |
| 网易云 `/api/song/enhance/player/url` | 正常返回 URL | **`url: null`** / `-462` |

关键点：网易云是**按接口分级**风控的，不是整个站点一刀切。

所以「前面很多歌曲能播」的原因有两个，都与网易云无关：

1. **歌单里那 219 首酷狗 + 862 首 kuwo 根本不是网易云的** —— 它们的音源由
   `PlaylistOut` 插件的**兜底引擎**解析，走的是 GD音乐台 / Meting / 落月API
   （这些服务服务器在**中国境内**，从新加坡能正常访问）。
2. 真正来自网易云的那部分，走的也是 PlaylistOut 的兜底引擎
   （`embeddedGdNeteaseUrl` / `embeddedMetingNeteaseUrl`），**绕开了网易云官方取链接口**。

只有「完整版搜索」插件是**直连网易云官方接口**的，所以只有它被风控。
换句话说：**网易云直连这条路从来就没通过，别的插件是靠境内聚合 API 兜的底。**

### 质疑 2：「搜索完整版插件的搜索源应该不是大平台，不会被轻易风控吧？」

这个判断**方向对、事实错**，而且正是问题的关键。

「完整版搜索」插件（`deploy/plugins/full-track.js`）是仓库里**唯一直连网易云官方 API** 的插件：

```
API_HOST = 'https://music.163.com'            // 直连网易云
SEARCH_ENGINES          = search/get + cloudsearch/pc
FALLBACK_SEARCH_ENGINES = search/pc + search/get/web
```

它的 4 个搜索引擎全部是网易云官方的，所以**全部**返回 `-462`。
而 QQ音乐、酷狗音乐这些插件用的都是**境内聚合 API**（落月API `api.vkeys.cn`、
Meting `api.injahow.cn`），所以不受影响。

用户的直觉指向了正确的解法：**「完整版搜索」不该只有一个会被风控的源**。

### 质疑 3：「要桌面版打开当中继，那这服务器平台还有什么意义？」

**成立。中继是止血，不是解法。** 服务器在新加坡，桌面端在国内，
中继等于让网页版的能力取决于「用户此刻是否开着桌面版」——
这不是一个可以长期维护的架构，且用户已经明确否决。

结论：**服务器必须自己就能搜、能取链、能取词**，中继只保留为可选的最后兜底。

## 二、服务器出口的能力实测矩阵

服务器出口：`74.220.52.132`（新加坡，Amazon AWS —— Render 新加坡节点）。
下列结论全部由部署在服务器上的探测插件实测得出（`deploy/plugins/source-probe.js`）。

| 通道 | 搜索 | 取链 | 歌词 | 说明 |
| --- | --- | --- | --- | --- |
| 网易云官方 | ❌ `code=-462` | ❌ `url:null` / `-462` | ✅ | 详情接口也可用 |
| GD音乐台 `music-api.gdstudio.xyz` | ❌ **Cloudflare 403 挑战页** | ❌ | ❌ | 见 §二.1 |
| Meting `api.injahow.cn/meting/` | ❌ 不支持 | ✅ 302 + 字节数 | — | 只能做取链兜底 |
| QQ 音乐官方 `c.y.qq.com` | ✅ | — | ✅ | 搜索/歌词全通 |
| 落月API `api.vkeys.cn` 取链 | — | ✅ | — | 只有 tencent 通道 |
| 酷狗 `songsearch.kugou.com` | ❌ 返回空 | — | — | 按境外 IP 过滤 |
| 酷狗 `mobileservice.kugou.com` | ✅ `total=412` | ✅ | ✅ | **境外可用的酷狗入口** |
| 酷我 `kuwo.cn` | ❌ 403 | — | — | 缺 csrf token |

### 二.1 初版方案被推翻：GD音乐台不是限流，是被 Cloudflare 挡

初版设计认定「GD音乐台只是限流、境外 IP 能用」（依据是经欧洲节点代理能拿到真实数据）。
**在服务器上实测推翻了这一点**：

```
GET https://music-api.gdstudio.xyz/api.php?types=search&source=netease&name=黄昏
→ HTTP 403, body = "<title>Just a moment...</title>"（Cloudflare 托管挑战）
```

搜索 / 取链 / 歌词三种请求**全部 403**。这是 Cloudflare 对机房 IP 的托管挑战，
Node 侧无法通过（需要执行 JS 挑战，且 TLS 指纹不像浏览器）。
只有中国境内 IP 才会被放行 —— 这解释了为什么本机一直能用、服务器一直不能。

结论：GD音乐台**只能保留为桌面端（境内）的兜底**，不能承担服务器的搜索职责。

### 二.2 为绕开 -462 试过并全部失败的手段

| 尝试 | 结果 |
| --- | --- |
| 换域名：`interface3.music.163.com` / `interface.music.163.com` / `m.music.163.com` | 全部 `-462`（`m.` 那个路径 404） |
| 换 UA + cookie：桌面 UA / 移动端 UA / 移动端 UA + `x-anticheatttoken` + `NMTID` + `_ntes_nuid` | 全部 `-462`（4 个搜索端点 × 3 组合 = 12 次） |
| 落月API 的网易云端点（`/music/netease/*` 共 11 个路径） | 全部 `HTTP异常：404 Not Found` |
| Meting `type=search` | `{"error":"unknown type"}`（HTTP 200，容易误判成成功） |
| 备选镜像 `api.pearktrue.cn` / `api.songsk.com` / `api.lolimi.cn` | DNS 不存在 |
| 备选镜像 `api.oioweb.cn` | HTTPS 自签名证书；HTTP 路径 404 |
| 备选镜像 `api.btstu.cn` / `www.heimuer.xyz` / `y.dskui.com` | 404 / 首页 HTML / DNS 不存在 |
| 一言的网易云代理 `v1.hitokoto.cn/nm/` | 404（该接口已下线） |
| Vercel 上的 netease-cloud-music-api 公共实例 | 部署已删除（`The deployment could not be found`） |
| 浏览器直连网易云（绕过服务器） | 网易云接口**不返回 `Access-Control-Allow-Origin`**，浏览器读不到响应 |

结论：**境外没有一个可用的网易云搜索代理**。网易云搜索在服务器上就是拿不到。

### 二.3 于是换思路：让别的来源来当「完整版」的供给方

「完整版搜索」的本质需求是「找到同一首歌的**整轨**版本」，
**并不要求这个版本来自网易云**。所以把供给方从「网易云一个源」改成「多源」：

- QQ 音乐：境外**搜索、取链、歌词全通**（取链走落月API vkeys，`ws.stream.qqmusic.qq.com` 直链 + Range 量长度）；
- 酷狗：境外**搜索、取链、歌词全通**（`mobileservice.kugou.com` 搜索 + `m.kugou.com` playInfo + `krcs`/`lyrics` 歌词）。

网易云则退居「桌面端主力 + 服务器端的详情/歌词/Meting 取链补充」。

## 三、最终方案：插件内多源

### 3.1 检索顺序

```
searchMulti(query, limit, offset, merge)
  1. 网易云官方 4 引擎并发      ← 桌面端命中，境外 -462（快速失败，约 0.5 秒）
  2. GD音乐台 types=search      ← 桌面端有效；境外 Cloudflare 403，直接放弃不重试
  3. QQ 音乐 client_search_cp   ← 境外可用
  4. 酷狗 mobileservice 搜索     ← 境外可用
```

- **单来源模式**（`search()` 用）：第一个有结果的来源就用，避免同一个平台在结果里出现两遍；
- **合并模式**（`getMusicAlternatives()` 用）：把各来源结果合并去重，跨源候选才有「换完整版」的价值。

### 3.2 合并模式的阈值：桌面端零变化

合并模式下**只有网易云给的候选少于 5 条时**才去补跑 QQ 与酷狗：

- 桌面端网易云直连就能搜到足够多的候选 → 不补跑 → 耗时与改造前基本一致（实测 827ms / 982ms）；
- 网页版服务端网易云一条都搜不到 → 补跑 QQ + 酷狗 → 两个源合计 16 条候选。

### 3.3 候选 id 编码：向后兼容老歌单

```
网易云   190072          ← 纯数字，保持原样（老歌单里存的就是这种 id）
QQ音乐   qq:000Sw6cm1GHNRw
酷狗     kg:9f9b82ec152747efaa81f8a45c0cf26a
```

`parseSourceId()` 解析前缀，`getMediaSource` / `getLyric` 按前缀分派到各自的通道。
**绝不能给网易云 id 加前缀** —— 已有歌单里的条目会全部取不到源。

### 3.4 各来源的取链与整轨判定

统一返回 `{ url, time(毫秒), size, br }`，`time` 是这段音源**实际能播**的时长：

| 来源 | 取链 | `time` 怎么来 |
| --- | --- | --- |
| 网易云官方 | `/api/song/enhance/player/url` | 接口直接给 `time` |
| 网易云聚合 | Meting（302）+ HEAD 取字节数 / GD音乐台 | `size * 8 / br` |
| QQ 音乐 | 落月API vkeys 取直链（按音质档降级） | Range 请求读 `content-range` 总字节数 → `size * 8 / kbps` |
| 酷狗 | `m.kugou.com/app/i/getSongInfo.php` | `fileSize * 8 / bitRate`（注意接口的 `time` 字段是**时间戳**不是时长） |

判定复用现有的 `isFullTrack()`：可播时长 / 声明时长 ≥ 0.9 才算整轨。

**Meting 通道原来有个真 bug**：它只给直链与字节数，不给 `time`，
于是整轨校验被整段跳过 —— 45 秒的试听片段会被当成整轨发出去。
现在按 128k 折算出 `time`（实测 721023 字节 → 45063ms，与官方 `time=45035` 吻合）。

### 3.5 各来源的检索条数上限（踩坑）

**超过上限不会报错，而是直接返回空结果**：

- QQ 音乐 `client_search_cp`：传 `n=100` 返回 **0 条**，`n=60` 正常 → 夹到 50；
- 酷狗 `mobileservice`：一律最多给 30 条 → 夹到 30。

不夹住的话，`getMusicAlternatives` 用 `limit=100` 检索时**两个来源都会返回空**，
表现为「网页版搜不到任何东西」。

### 3.6 限流与缓存

- GD音乐台：请求**串行排队**（实测并发 8 个会全部 503），成功一次后进入 40 秒冷却期；
  遇到 **403（Cloudflare）直接放弃不重试**（重试没有意义，还白等 25 秒）。
- 搜索结果缓存 10 分钟（模块级 `Map`），既提速又少打限流额度。
- 逐个取链的来源（QQ / 酷狗）按来源限量：网易云 25（批量接口）、QQ 10、酷狗 12，并发上限 4。

## 四、为什么不选其它方案

| 方案 | 结论 | 证据 |
| --- | --- | --- |
| GD音乐台做服务器的搜索通道 | ❌ 境外被 Cloudflare 403 挑战页挡死 | §二.1 |
| 找一个境外可用的网易云代理 | ❌ 11 类候选全部实测失败 | §二.2 |
| 浏览器直连网易云 | ❌ 不返回 CORS 头，浏览器读不到响应 | §二.2 |
| 服务端加出站代理 | ❌ 代理本身也从新加坡出去，一样被风控 | — |
| 换一个境内 PaaS 部署服务端 | ❌ Render / Fly.io 均无中国大陆区域 | — |
| 保留桌面端中继作为前提 | ❌ 用户已明确否决 | 用户反馈 |
| **插件内多源（网易云 + QQ + 酷狗）** | ✅ 境外 QQ 与酷狗全链路可用，服务器自洽 | §二 / §三 |
| 桌面端中继作为**可选**的最后兜底 | ✅ 保留但不作为架构前提 | — |

## 五、验收标准

1. **服务器（桌面端关闭）**上调用「完整版搜索」的 `search`，返回带 `duration` 的条目，
   来源为 QQ 或酷狗，**不经过桌面端中继**。
2. 服务器上调用 `getMediaSource`，返回可下载的 `ws.stream.qqmusic.qq.com` /
   `sharefs.kugou.com` 直链。
3. 服务器上调用 `getLyric`，返回带时间轴歌词。
4. 服务器上调用 `getMusicAlternatives`，返回**同时包含 QQ 与酷狗**的候选，且带 `duration`。
5. 桌面端（国内 IP）行为不回退：仍优先走网易云官方接口，耗时与改造前持平。
6. `npm test` 与 `npx tsc --noEmit` 全绿。
