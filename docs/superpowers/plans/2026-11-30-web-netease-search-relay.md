# 网页版网易云搜索独立通路 —— 实施计划

> 对应设计：`docs/superpowers/specs/2026-11-30-web-netease-search-relay-design.md`
> 日期：2026-11-30

## 目标

让网页版服务器（Render 新加坡）**不依赖桌面端中继**就能搜到并播放网易云歌曲；
桌面端行为保持不变。

## 步骤

### 步骤 1：给 `full-track.js` 加 GD音乐台通道

文件：`deploy/plugins/full-track.js`

新增常量：

```js
const GD_API = 'https://music-api.gdstudio.xyz/api.php';
const GD_TIMEOUT = 8000;
const GD_MAX_RETRY = 2;
const GD_RETRY_DELAYS = [300, 900];
```

新增函数：

- `gdRequest(params)` —— 带退避重试的 GET（限流时重试 2 次）。
- `gdSearch(query, limit)` —— `types=search&source=netease`，归一化成
  与网易云搜索结果**同一套字段**（`id`/`name`/`ar`/`al`/`dt`），这样下游
  过滤与打分逻辑可以完全复用。
- `gdResolveDuration(ids)` —— 用网易云 `/api/song/detail`（境外可用）
  批量补 `dt`（duration）与封面。
- `gdFetchPlaySources(ids)` —— `types=url&source=netease`，返回
  `{url, br, size}`，其中可播秒数由 `size / (br/8)` 反推。

改造既有函数：

- `searchMulti()` —— 直连引擎全灭时，追加 GD音乐台通道；
  再用 `gdResolveDuration` 补 duration。
- `searchByEngine()` —— 识别「引擎被拦」与「确实没匹配」，
  GD音乐台返回空数组要算作「被限流」而不是「没结果」。
- `fetchPlaySources()` —— 直连 `player/url` 拿不到 `url` 时，
  改走 GD音乐台；返回的条目带上 `time`（由 size/br 反推），
  让 `isFullTrack` 的判定逻辑原样可用。
- `getMediaSource()` —— `source.url` 为空**不再直接抛错**，
  改为尝试 GD音乐台取链；两条都不通才抛错。
- `getLyric()` —— 网易云歌词为空时，改走 GD音乐台 `types=lyric`。

### 步骤 2：本地验证插件逻辑

- 用 `node -e` 直接加载插件，喂一个假的 `require('axios')`，
  验证 `search` / `getMediaSource` / `getLyric` 三个方法的返回结构。
- `npx tsc --noEmit`（插件是纯 JS，不参与类型检查，但确认没破坏其它文件）。

### 步骤 3：部署并验证服务器独立工作

```bash
npx tsc --noEmit
node scripts/build-web.js
node scripts/build-web-server.js
git push origin master        # 触发 Render 重新构建
```

线上验证（**桌面端保持关闭**，确保不是中继兜的底）：

```powershell
# 1) 搜索：应返回网易云条目且带 duration
POST https://musicfree-web.onrender.com/api/plugin/call
body: {"hash":"<新 hash>","platform":"完整版搜索","method":"search","args":["黄昏",1,"music"]}

# 2) 取链：应返回 music.126.net 直链
body: {"...","method":"getMediaSource","args":[{"id":"190072","platform":"完整版搜索","title":"黄昏","artist":"周传雄","duration":344},"standard"]}

# 3) 歌词：应返回带时间轴歌词
body: {"...","method":"getLyric","args":[{"id":"190072",...}]}
```

再跑一遍公网回归：`node scripts/verify-web-deploy-public.js https://musicfree-web.onrender.com`

### 步骤 4：同步插件到便携版

```bash
npm run package
npm run deploy:portable
```

运行时插件目录：`release/portable/portable/userData/musicfree-plugins/full-track.js`
（该目录被 gitignore，需手工同步；仓库副本在 `deploy/plugins/`）。

### 步骤 5：提交

英文 Conventional Commits，一件事一个 commit：

```
feat(plugin): add a domestic aggregator channel to the full-track plugin
docs: design the web netease search relay
chore(portable): rebuild the shipped desktop bundle
```

## 风险与回滚

- **GD音乐台限流**：搜索/取链都带 2 次退避重试；仍失败时错误信息里
  明确写「网易云直连与 GD音乐台均不可用」，便于定位。
- **桌面端不受影响**：通道 A 优先，只有它失败才走 B；
  国内 IP 下通道 A 正常，行为与现在完全一致。
- **回滚**：插件是单文件，回滚只需还原 `deploy/plugins/full-track.js`，
  再 `npm run package && npm run deploy:portable` 并推送。
