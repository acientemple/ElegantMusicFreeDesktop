# 网页版网易云搜索的独立通路设计

> 日期：2026-11-30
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
| 网易云 `/api/song/enhance/player/url` | 正常返回 URL | **`url: null`** |

关键点：网易云是**按接口分级**风控的，不是整个站点一刀切。
- 搜索接口（`search/get`、`cloudsearch/pc`、`search/pc`、`search/get/web`）→ 境外一律 `-462`；
- 详情接口 → 境外可用；
- 歌词接口 → 境外可用；
- **取链接口 → 境外可用但返回 `url: null`**（拿不到播放地址）。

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
API_HOST = 'https://music.163.com'          // :16
SEARCH_ENGINES        = search/get + cloudsearch/pc   // :124-145
FALLBACK_SEARCH_ENGINES = search/pc + search/get/web  // :147-170
```

它的 4 个搜索引擎全部是网易云官方的，所以**全部**返回 `-462`。
而 QQ音乐、酷狗音乐这些插件用的都是**境内聚合 API**（落月API `api.vkeys.cn`、
Meting `api.injahow.cn`），所以不受影响。

用户的直觉指向了正确的解法：**把「完整版搜索」的搜索源换成境内聚合 API**。

### 质疑 3：「要桌面版打开当中继，那这服务器平台还有什么意义？」

**成立。中继是止血，不是解法。** 服务器在新加坡，桌面端在国内，
中继等于让网页版的能力取决于「用户此刻是否开着桌面版」——
这不是一个可以长期维护的架构，且用户已经明确否决。

## 二、境内聚合 API 的实测结论

对 `music-api.gdstudio.xyz`（GD音乐台，**服务在境内**）逐接口实测：

| 接口 | 可用 | 备注 |
| --- | --- | --- |
| `types=search&source=netease` | ✅ | 返回 `id`/`name`/`artist[]`/`album`/`pic_id`/`url_id`/`lyric_id` |
| `types=url&source=netease&id=..&br=..` | ✅ | 返回 `music.126.net` 直链 + `br` + `size` |
| `types=lyric&source=netease&id=..` | ✅ | 返回完整带时间轴歌词 |
| `types=pic&source=netease&id=..` | ✅ | 返回封面直链 |
| `source=tencent` / `kuwo` / `kugou` / `xiami` | ❌ | `Value of 'source' is not supported` |

**关键验证：GD音乐台不是按 IP 封锁的。**
经欧洲节点（allorigins）代理访问 GD音乐台，`types=search` 返回了真实网易云条目
（`{"id":"190072","name":"黄昏","artist":["周传雄"],...,"source":"netease"}`），
证明境外 IP 访问 GD音乐台本身没问题 —— 它只是**限流**（连续请求时约 60~80% 返回 503，
重试即可成功，实测 12 次间隔请求有 11 次 503、间隔 10 秒时成功率约 50%）。

所以 GD音乐台的正确用法是：**带退避重试的备用通道**，而不是唯一通道。

补充实测：`m801.music.126.net` 的直链从新加坡服务器**可以正常下载**
（服务器 `/api/proxy` 取到了完整字节流，`music.126.net` 已在代理白名单里）。

## 三、方案

### 3.1 插件内多通道，而不是服务端中继

改造 `deploy/plugins/full-track.js`，给每个能力配**两条通道**：

```
能力            通道 A（直连网易云）        通道 B（GD音乐台，境内聚合）
─────────────────────────────────────────────────────────────────────
search          music.163.com/api/search/*  music-api.gdstudio.xyz  types=search
取链            /api/song/enhance/player/url  types=url
歌词            /api/song/lyric               types=lyric
```

**通道 A 优先**：桌面端在国内，官方接口更快更准、还能用用户自己的 Cookie 登录态。
**通道 B 兜底**：通道 A 返回 `-462` / `url: null` / 抛错时自动切到 B。

这样：
- 桌面端行为**完全不变**（走的是官方接口，还多了取链失败的自动降级）；
- 网页版服务器**不再需要桌面端中继**，自己就能搜到网易云。

### 3.2 取链失败要能自动降级，而不是抛错

现有 `getMediaSource` 在 `source.url` 为空时直接 `throw`。
境外 IP 下网易云**会正常返回 200 + `url: null`**（不是报错），
所以必须把「`url` 为空」也当成一次通道失败，才能落到 GD音乐台。

另外通道 B 返回的是 `music.126.net` 直链，**不带 referer 也能下载**，
所以取链成功时 headers 只保留 `user-agent`。

### 3.3 搜索结果需要 duration

网易云搜索结果自带 `duration`，但 GD音乐台的搜索结果**只有**
`id`/`name`/`artist[]`/`album`/`pic_id`/`url_id`/`lyric_id` —— **没有 duration**。

而「完整版搜索」的两个核心场景都离不开 duration：

- `search()`：只保留能整轨播放的歌曲，靠 `source.time` 与声明时长比对；
- `getMusicAlternatives()`：`pickFullVersion` 要求候选有 `duration`，
  缺了会被 `isFullVersionCandidate` 淘汰（`src/renderer/core/music-full-version/pure.ts:165-168`）。

解决方案：**用网易云详情接口补 duration**。
实测 `/api/song/detail` 在境外**是可用的**（服务器实测返回
`{"id":"190072","title":"黄昏","artist":"周传雄","duration":344,"artwork":"https://p4.music.126.net/...jpg"}`），
而且它支持批量 `ids=[...]`。

于是通道 B 的搜索流程是：

```
GD音乐台 types=search  →  拿到 id 列表
        ↓
网易云 /api/song/detail（批量，境外可用）→ 补 duration / artwork
        ↓
用 duration 做候选过滤（与通道 A 一致）
```

**这是本方案里最关键的一环**：搜索走境内聚合，详情走网易云官方
（官方详情接口恰好对境外开放），两者互补。

### 3.4 整轨判定在通道 B 怎么算

通道 A 的 `player/url` 返回 `time`（实际可播毫秒），通道 B 的 `types=url`
返回 `size` + `br`，可以用 `size / (br / 8)` 反推可播秒数 —— 这与现有
`isFullTrack` 里「没有 time 时退回按字节数反推」的分支（`full-track.js:700-701`）一致，
所以判定逻辑可以复用。

### 3.5 限流退避

GD音乐台限流明显，因此每个 GD 请求都要：
- 超时 8 秒（比官方接口短，因为它更可能是慢而不是死）；
- 失败后**最多重试 2 次**，间隔 300ms / 900ms；
- 连续失败时把错误信息带上，让上层知道是「两条通道都不通」而不是「没搜到」。

## 四、为什么不选其它方案

| 方案 | 结论 | 证据 |
| --- | --- | --- |
| 落月API（`api.vkeys.cn`）做网易云搜索 | 端点全部 404：`/v2/music/netease/song/search`、`/v2/music/netease/song/url`、`/v3/music/netease/song/search`、`/music/netease/song/search` 均返回 `HTTP异常：404 Not Found` | 2026-11-30 实测 16 个路径 |
| Meting（`api.injahow.cn/meting/`）做搜索 | `types=search` 返回 API 说明页，不支持搜索；`type=url` 是 302 跳转（可做取链兜底，不能做搜索） | 2026-11-30 实测 |
| 换一个境内 PaaS 部署服务端 | Render / Fly.io 均无中国大陆区域 | — |
| 服务端加出站代理 | 代理本身也从新加坡出去，一样被风控 | — |
| 保留桌面端中继 | 用户已明确否决；且它让网页版能力取决于桌面端是否在线 | 用户反馈 |
| **GD音乐台做聚合通道** | **搜索 / 取链 / 歌词 / 封面全部实测可用，且不按 IP 封锁** | 见 §二 |

## 五、验收标准

1. 服务器上直接调用「完整版搜索」的 `search`，返回网易云条目（含 `duration`），
   **不经过桌面端中继**。
2. 服务器上调用「完整版搜索」的 `getMediaSource`，返回可下载的 `music.126.net` 直链。
3. 服务器上调用「完整版搜索」的 `getLyric`，返回带时间轴歌词。
4. 服务器上调用「完整版搜索」的 `getMusicAlternatives`，返回带 `duration` 的候选。
5. 桌面端（国内 IP）行为不回退：仍优先走网易云官方接口。
6. `npm test` 与 `npx tsc --noEmit` 全绿。
