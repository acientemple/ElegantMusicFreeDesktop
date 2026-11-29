# 网页版完整版搜索独立通路 —— 实施计划（多源方案）

> 对应设计：`docs/superpowers/specs/2026-11-30-web-netease-search-relay-design.md`
> 日期：2026-11-30（晚间修订：实测推翻初版「GD音乐台聚合」方案，改为多源）

## 目标

让网页版服务器（Render 新加坡）**不依赖桌面端中继**就能搜到、播到、唱到完整版的歌；
桌面端行为保持不变。

## 步骤

### 步骤 1：给 `full-track.js` 加 QQ 音乐与酷狗通道

文件：`deploy/plugins/full-track.js`（唯一改动的源码文件）

新增常量：

```js
const QQ_SEARCH_API  = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const QQ_LYRIC_API   = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg';
const QQ_LINK_API    = 'https://api.vkeys.cn/music/tencent/song/link';
const KUGOU_SEARCH_API  = 'https://mobileservice.kugou.com/api/v3/search/song';
const KUGOU_PLAY_API    = 'https://m.kugou.com/app/i/getSongInfo.php';
const KUGOU_LYRIC_SEARCH_API   = 'https://krcs.kugou.com/search';
const KUGOU_LYRIC_DOWNLOAD_API = 'https://lyrics.kugou.com/download';

const QQ_ID_PREFIX = 'qq:';
const KG_ID_PREFIX = 'kg:';
```

新增函数：

- `parseSourceId(id)` —— 纯数字是网易云，`qq:` / `kg:` 前缀是另外两个来源。
- `searchQq(query, limit)` —— 归一化成网易云同款字段（`id`/`name`/`ar`/`al`/`dt`）。
- `searchKugou(query, limit)` —— 同上（`duration` 是秒，要 ×1000）。
- `fetchQqSource(mid, quality)` —— vkeys 取链 + Range 量可播长度。
- `fetchKugouSource(hash)` —— playInfo 取链 + 由 `fileSize/bitRate` 反推可播长度。
- `fetchQqLyric(mid)` / `fetchKugouLyric(title, artist, duration, hash)`。
- `mapWithLimit(items, limit, fn)` —— 并发受限地跑一批取链。
- `limitCandidates(songs)` —— 按来源限量（网易云 25 / QQ 10 / 酷狗 12）。
- `readCache` / `writeCache` —— 搜索结果缓存 10 分钟。

改造既有函数：

- `searchMulti(query, limit, offset, merge)` —— 按
  「网易云官方 → GD音乐台 → QQ → 酷狗」顺序取源；
  `merge=true` 时合并多源，但**网易云候选 ≥ 5 条就不补跑**（桌面端零变化）。
- `fetchPlaySources(songs)` —— 按来源分派取链（网易云批量 + 聚合兜底，QQ/酷狗逐个）。
- `getMediaSource()` / `getLyric()` —— 按 id 前缀分派到对应来源的通道。
- `gdRequest()` —— 遇到 **403（Cloudflare 挑战）直接放弃不重试**；
  GD请求**串行排队**，成功一次后 40 秒冷却。
- `metingFetchPlaySource()` —— 由字节数折算出 `time`（原来缺这个字段，
  导致整轨校验被跳过，45 秒试听片段会被当成整轨）。

### 步骤 2：本地验证插件逻辑

用 `node` 直接加载插件 + 假的 `require('axios')`，跑两种模式：

- **桌面模式**（不拦截）：网易云直连应命中，耗时与改造前持平；
- **境外模式**（拦截 `/api/search/*`、`player/url` 返回 `url:null`、GD 返回 403）：
  应退到 QQ / 酷狗，搜索、完整版候选、取链、歌词四项全通。

同时确认 `npx tsc --noEmit` 与 `npx eslint ./src --quiet` 全绿。

### 步骤 3：部署并验证服务器独立工作

```bash
npx tsc --noEmit
git push origin master        # 触发 Render 重新构建
```

线上验证（**桌面端保持关闭**，确保不是中继兜的底）：

```powershell
POST https://musicfree-web.onrender.com/api/plugin/call
# 1) 搜索：应返回带 duration 的条目（QQ 或酷狗来源）
{"hash":"<新 hash>","platform":"完整版搜索","method":"search","args":["黄昏",1,"music"]}
# 2) 完整版候选：应同时包含 qq: 与 kg: 两种 id
{"...","method":"getMusicAlternatives","args":[{"id":"190072","platform":"完整版搜索","title":"黄昏","artist":"周传雄","duration":344},1]}
# 3) 取链 / 歌词：用上一步返回的 id 原样传入
```

再跑一遍公网回归：`node scripts/verify-web-deploy-public.js https://musicfree-web.onrender.com`

### 步骤 4：删掉探测插件并同步插件到便携版

```bash
rm deploy/plugins/source-probe.js        # 一次性诊断插件，用完即删
npm run package
npm run deploy:portable
```

运行时插件目录：`release/portable/portable/userData/musicfree-plugins/full-track.js`
（该目录被 gitignore，需手工同步；仓库副本在 `deploy/plugins/`）。

### 步骤 5：提交

英文 Conventional Commits，一件事一个 commit：

```
docs: design the multi-source full-track search for the web server
feat(plugin): make the full-track plugin search multiple sources
chore(plugin): remove the source probe plugin
chore(portable): rebuild the shipped desktop bundle
```

## 风险与回滚

- **网易云搜索在服务器上不可用**：这是实测结论，不打算再绕；
  服务器的完整版供给由 QQ 与酷狗承担，桌面端由网易云直连承担。
- **QQ / 酷狗的取链是逐个请求**：已按来源限量 + 并发 4，避免拖垮整体耗时。
- **各来源条数上限**：QQ 超过 50 条、酷狗超过 30 条会**静默返回空**，
  代码里已夹住。
- **桌面端不受影响**：网易云直连优先，候选足够时根本不补跑其它来源。
- **回滚**：插件是单文件，回滚只需还原 `deploy/plugins/full-track.js`，
  再 `npm run package && npm run deploy:portable` 并推送。
