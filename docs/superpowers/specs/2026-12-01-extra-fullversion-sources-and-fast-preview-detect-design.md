# 完整版搜索扩容与试听片段提前判定设计

> 日期：2026-12-01
> 目标一：给「完整版搜索」增加更多可用的音乐来源，��可能快地命中同一首歌的完整版。
> 目标二：不再靠「播到第 7 秒」才发现拿到的是 30 秒试听片段。

## 背景

用户提出三条：

1. 完整版搜索能不能加哔哩哔哩、酷我、酷狗等源？能不能设计一种算法，
   尽量快地命中对应的完整版音乐？
2. 每次都要播放到大概 7 秒才触发完整版搜索，有没有更快的判定方式？
3. 桌面版与网页版是什么关系，改桌面版会不会影响网页版？

## 一、备选源的实测结论

先回答「能不能加」。逐个实测（2026-12-01，从境内出口）：

| 源 | 歌曲检索接口 | 结果 |
| --- | --- | --- |
| **哔哩哔哩** | `api.bilibili.com/x/web-interface/search/type?search_type=video` | ✅ `code=0`，20 条/页，`numResults=1000`。搜「反方向的钟」首条即「【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《反方向的钟》- 周杰伦 - '𝐌𝐕视听'」 |
| **酷狗** | `mobileservice.kugou.com/api/v3/search/song` | ✅ `status=1`，total=480，直接给 `hash`（取链要用） |
| **酷我** | `www.kuwo.cn/api/www/search/searchMusicBykeyWord` | ❌ `{"success":false,"message":"The request is illegal!"}`。带 cookie、带自造 `csrf`、走 `www`/`api`/`m` 三个域名，全都一样被挡 |

**结论**：

- **B 站可以加，而且是最有价值的一个** —— B 站上「无损音质」「完整版」「官方 MV」
  这类用户上传的音频，恰好是各音乐平台被 VIP 墙挡住时唯一能拿到的完整音源。
- **酷狗已经在用** —— `full-track.js` 的歌曲检索里本来就有酷狗通道
  （`searchViaChannel('酷狗', ...)`），它的问题不是「没有源」而是「跑得慢」，见第三节。
- **酷我加不了** —— 接口层面被封锁，不是参数没调对。这与之前「酷我无法按关键词搜歌单」
  是同一堵墙。

### B 站加在哪里：插件层，不是 full-track 里

`full-track.js` 里再塞一个 B 站通道，要自己实现一遍 WBI 签名、播放信息提取、
音频流选择 —— 两百来行重复代码，而且 `full-track` 自己还得实现一份 B 站取链。

但应用层**本来就有**一个多插件池：

```ts
// src/renderer/core/music-full-version/index.ts
const plugins = PluginManager.getSupportedPlugin("getMusicAlternatives");
```

所有实现了 `getMusicAlternatives` 的插件，检索结果会被合并成一个候选池，
再由统一的 `pickFullVersion` 挑最好的那个。

所以正确做法是：**给 `bilibili-music.js` 加 `getMusicAlternatives`**。
B 站插件已经有 `search`（搜视频）和 `getMediaSource`（抽 DASH 音频流），
`getMusicAlternatives` 只需要把两者串起来。

这样一来：

- B 站自动成为完整版候选源，**桌面版与网页版同时生效**（这段逻辑两端共用）；
- 不重复实现 WBI 签名与取流；
- 语义正确：B 站条目本来就是「另一个平台的同一个版本」，与网易云 / QQ / 酷狗
  的条目在候选池里是平级的。

### B 站候选的筛选

B 站标题长这样：`【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《反方向的钟》- 周杰伦 - '𝐌𝐕视听'`。

- 歌名匹配：标题里包含原曲歌名（去掉书名号、方括号等噪声后比较）；
- 歌手匹配：B 站的 `artist` 字段是 UP 主名，不是歌手，所以 `isOriginArtist`
  要按「标题里有没有出现歌手名」来判，而不是看 UP 主名；
- 时长：B 站搜索结果自带 `duration`（`4:35` 这种），直接用。

## 二、试听片段为什么要等 7 秒

现在的判定链路：

```
audio.ontimeupdate / ondurationchange / onloadedmetadata
        ↓
captureRealDuration(duration)          ← track-player/index.ts
        ↓
checkPreviewClip(item, measuredDuration)
        ↓
isPreviewItem(declared, measured)      ← music-full-version/pure.ts
        ↓ 命中才检索
findFullVersion(item, measured)
```

`captureRealDuration` 的第一行是：

```ts
if (!isFinite(duration) || duration <= 0) {
    return;   // ← 关键
}
```

流式音源在浏览器里，时长先是 `Infinity`，要等缓冲够了浏览器才估算出真实值，
`ondurationchange` 那一刻才拿到有限值 —— **这就是那 7 秒**。

`isPreviewItem` 有三条判据：

1. 声明时长本身就短（≤60 秒）→ 播放前就能判定 ✅
2. 实测时长短（≤60 秒）→ **要等浏览器量出来** ❌
3. 声明是长歌、实测被截断（≤ 声明 × 0.6）→ **要等浏览器量出来** ❌

第 1 条覆盖不了主流平台的真实情况：条目上写的是**整首歌**的时长（4:35），
实际给的音频只有 30 秒。光看声明时长发现不了。

### 关键洞察：插件在取链时就知道真实长度

各家取链接口都带体积与码率：

| 平台 | 取链返回 | 真实时长 |
| --- | --- | --- |
| 网易云 | `/api/song/enhance/player/url` → `size` + `br` | `size * 8 / br / 1000` 秒 |
| 酷狗 | `playInfo` → `fileSize` + `bitRate` | `fileSize * 8 / bitRate / 1000` 秒 |
| QQ | vkeys → 码率 + Range 探测大小 | `size * 8 / kbps / 1000` 秒 |
| 哔哩哔哩 | 搜索结果自带 `duration` | 直接用 |

这些数字在**取链那一刻**就到手了，只是以前没往应用层回传，
应用层只能等浏览器自己量。

### 方案：插件回传真实时长

1. `src/types/plugin.d.ts` 的 `IMediaSourceResult` 增加可选字段 `duration?: number`（秒）。
   可选字段，老插件不受影响。
2. 能算出真实时长的插件取链时把它填上。
3. 渲染层拿到音源后立刻判定：

```ts
const realDuration = mediaSource.duration;
if (realDuration && isPreviewItem(nextMusicItem.duration, realDuration)) {
    // 已知是试听片段：立刻开始找完整版，不等浏览器量
    this.checkPreviewClip(nextMusicItem, realDuration);
}
```

`checkPreviewClip` 是异步的，不 `await`，**不挡播放** —— 与现在「先唱起来，
拿到结果再换」的策略一致。区别只在于：检索在 **第 0 秒**就发起了，
而不是第 7 秒。

效果：换完整版的时刻从「播到 7 秒」提前到「播到 1~3 秒」（取决于检索耗时）。

判定逻辑本身（`isPreviewItem`）不动，它已经在 `pure.ts` 里且有单测覆盖。

## 三、快速命中算法

### 现在的慢在哪

`full-track.js` 的 `getMusicAlternatives`：

```js
for (const query of buildQueries(title, artist)) {   // 串行，2~3 个 query
    const result = await searchMulti(query, ...);     // 内部也是串行
}
```

`searchMulti` 内部：

```js
const official = await searchNeteaseOfficial(...);   // 串行
if (!songs.length) { await searchViaAggregator(...); } // 串行
if (needMoreSources) {
    const qq = await searchViaChannel('QQ音乐', ...);  // 串行
    const kg = await searchViaChannel('酷狗', ...);    // 串行
}
```

**最坏情况 = 3 个 query × 4 个源 = 12 次串行网络往返。**
墙钟时间 = 所有请求耗时之和。

### 改法：并发 + 早退

**第一层：保留「网易云优先」。**
境内桌面版网易云第一个就命中，这个快路径不能退化 —— 否则每次都白跑 QQ 与酷狗，
既慢又给那两个平台添麻烦。

**第二层：query 之间并发。**
`buildQueries` 产生的多个 query 同时发起，而不是一个跑完再跑下一个。

**第三层：源之间并发。**
QQ 与酷狗本来就是「网易云不够时才补跑」的两个源，两者之间没有依赖，
应该并发而不是串行。

**第四层：早退。**
一旦已经攒够**合格候选**（歌名对得上 + 时长够长），立刻用这批结果，
不再等剩下的 query。

早退的判定放在插件层：候选要先经过「歌名匹配 + 时长达标」筛选，
只有筛选后还剩够数才算够用 —— 否则拿回来一堆无关结果也算「够」，
早退就变成提前返回垃圾。

### 为什么不把网易云也并发出去

因为桌面版绝大多数情况网易云直接命中，此时另外三个源的结果根本用不上。
先并发再丢弃，等于每次播放都让四个平台各吃一遍请求。
分成「先网易云，不够再并发补跑」两层，既保住境内快路径，
又让境外（网易云被风控）的补跑阶段变成一次并发而不是两次串行。

## 四、改动清单

| 文件 | 改动 |
| --- | --- |
| `deploy/plugins/bilibili-music.js` | 抽出 `searchVideos()`；新增 `getMusicAlternatives()`；`getMediaSource` 回传 `duration` |
| `deploy/plugins/full-track.js` | `getMusicAlternatives` 的多 query 改并发 + 早退；`searchMulti` 里 QQ ∥ 酷狗；取链回传 `duration` |
| `deploy/plugins/music-chart.js` | 网易云与酷狗取链回传 `duration` |
| `src/types/plugin.d.ts` | `IMediaSourceResult` 增加 `duration?: number` |
| `src/renderer/core/track-player/index.ts` | 取链后用回传的时长提前判定片段 |

不涉及 `src/renderer/core/music-full-version/pure.ts` —— 判定逻辑不动。

## 五、验证

- 单测：并发合并与早退的纯逻辑抽成零依赖模块后用 `node:test` 覆盖；
- 插件层：直接加载插件，`getMusicAlternatives` 看 B 站候选是否进入结果、
  时长是否正确；
- 服务端层：本地 `out/web-server` 起在 8788，走真实插件沙箱调
  `/api/plugin/call`；
- 线上：Render 新加坡节点验 `/api/plugin/call` 的 `getMusicAlternatives`；
- 浏览器端到端：播放一首已知是试听的歌，确认完整版替换的时刻从 7 秒提前。

## 六、桌面版与网页版的关系（回答用户第三问）

**网页版复用桌面版的组件与核心逻辑，不是另写一套。**

- 入口：`src/web/index.tsx` 直接 import `@renderer/components/Modal`、
  `pages/main-page`、`core/track-player`；
- `src/web/bridge.ts` 把 preload 暴露的 `@shared/*` API 面**换成 HTTP 调用**，
  形状必须与 preload 一致（`src/shared/*/renderer.ts` 在模块求值时就读
  `window["@shared/xxx"]`）；
- `src/web/stubs/` 替换掉桌面专属模块（`electron-log/renderer`、
  `core/local-music`）；
- `isWeb()` 全仓库 12 处，都在 `src/renderer/` 里做分支。

**所以：改 `src/renderer/components|core/`、`src/shared/` 会直接影响网页版。**

改桌面版时必须同时考虑的六件事：

1. 新用 `window["@shared/x"]` → 必须在 `src/web/bridge.ts` 里一并实现，
   否则网页版顶层拿到 `undefined`，静默失效；
2. 新 import Node 内置模块（`path` / `fs`）→ 网页构建直接失败
   （`config/webpack.web.config.ts` 把它们设为 false）；
3. 改 `src/shared/*/main.ts` → 同时影响网页服务端（`src/server/index.ts` 复用它们），
   新 Electron API 要补进 `src/server/stubs/electron.ts`；
4. 桌面专属能力在网页版是 no-op 桩（`bridge.ts:223-263`），
   不报错、只「点了没反应」，新增窗口/文件能力必须同时加 `isWeb()` 分支与桩；
5. `src/renderer/core/local-music/` 新增子文件 → 只有整目录与 `store`
   两个后缀被 webpack 替换，新文件会把 fs/chokidar 带进 bundle；
6. `src/shared/service-manager/common.ts` 的 `ServiceName` 变动 →
   `bridge.ts:191-196` 硬编码只代理 RequestForwarder，其余服务网页版拿不到。

**规范建议**：把「网页版兼容性」当成桌面版改动的**验收项**，而不是事后补救。
新增 `window["@shared/x"]` 依赖时，同一个 commit 里必须包含 `bridge.ts` 的实现；
新增 Electron 依赖时，同一个 commit 里必须包含 `isWeb()` 分支与对应桩。
改完跑一次 `npm run build:web`，这一步能挡住上面第 2、3 条的大部分问题。
