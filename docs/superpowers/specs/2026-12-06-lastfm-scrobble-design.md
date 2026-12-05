# Last.fm Scrobble 设计（桌面优先 · 不碰音频链路）

> 日期：2026-12-06
> 范围：桌面播放器「播放记录上报 Last.fm」（scrobble）与「正在播放」（now playing）。
> 硬约束（用户指定）：**不碰音频链路**。
> 护栏：`docs/architecture/feature-guardrails.md`。

---

## 1. 目标与边界

### 1.1 做什么

| 能力 | 说明 |
| --- | --- |
| 正在播放（now playing） | 切歌/起播时向 Last.fm 上报 `track.updateNowPlaying` |
| 收听记录（scrobble） | 达到 Last.fm 官方阈值后提交 `track.scrobble`，每首一次 |
| 账号连接 | 设置页填 API Key / Secret → 申请 token → 浏览器授权 → 换取 session key |
| 开关 | 可随时启用/停用；停用不发任何网络请求 |

### 1.2 「不碰音频链路」的确切含义（本设计的红线）

**允许**（只读订阅，不改 track-player 一行）：

- `trackPlayer.on(PlayerEvents.MusicChanged | StateChanged | ProgressChanged, cb)`
  —— 这是 `track-player/index.ts:245-251` 已公开的 `EventEmitter` 订阅接口；
- 读 `IMusic.IMusicItem` 的 `artist / title / album / duration`（只读字段）；
- 读 `PlayerState` 判断是否在播放。

**禁止**（一律不出现在本功能 diff 里）：

- `src/renderer/core/track-player/index.ts` 任何修改；
- `audio-controller.ts` / `AudioContext` / `captureStream` / `crossOrigin` / gain / `<audio>`；
- `setAutoNextInterceptor`、切歌调度、音量、输出设备、音源请求。

> 睡眠定时（P1-2）已经证明「只订阅事件 + 只调 `pause()`」的模式可行；
> 本功能更轻——**连 `pause()` 都不调，纯旁路监听 + 发 HTTP**。

### 1.3 明确不做

- 不做音频指纹识别、不做曲目元数据纠错（MusicFree 的 `artist/title` 原样上报）；
- 不做离线补传队列 / 失败重试持久化（首版只做内存内当次会话，见 §7 风险）；
- 不做「喜欢/取消喜欢」（`track.love`）与歌单同步，留后续；
- 不做网页版 / 移动版（按用户约定延后）。

---

## 2. 关键约束与方案对比

### 2.1 凭据从哪来（最重要的决策）

Last.fm API（`ws.audioscrobbler.com/2.0`）要求 `api_key` + `api_secret` 签名，
`track.scrobble` 还要用户级 `sk`（session key）。**本项目没有、也不能编造
Last.fm 官方分配的 Key/Secret**——硬编码进开源客户端等于把密钥公开，
且我无法验证其真实性。

| 方案 | 做法 | 取舍 |
| --- | --- | --- |
| A. 内置应用级 Key/Secret | 硬编码一组凭据 | ❌ 不采纳：无真实凭据、开源即泄露、无法验证 |
| **B. BYOK（用户自带）** | 用户去 `last.fm/api/account/create` 申请，填进设置页 | ✅ **采纳**：零编造、零泄露、完全可验证，与项目既有 `lyric.recognition.token` / `webServer.token` 同一模式 |
| C. 只收 session key | 让用户自己跑 API 换 sk 再填 | 门槛过高；但作为 B 的**兜底输入**保留 |

**决定**：B 为主，C 为兜底（已有 sk 的高级用户可直接粘贴，跳过授权流程）。

### 2.2 认证流程：桌面应用无回调 URL

Last.fm 桌面授权是「三段式」，不依赖回调地址：

1. `auth.getToken`（签名）→ `token`
2. `shell.openExternal("https://www.last.fm/api/auth/?api_key=…&token=…")`
   —— 用户在系统浏览器点「Allow」
3. 用户回到应用点「我已授权」→ `auth.getSession`（签名）→ `sk` + `username`

| 方案 | 取舍 |
| --- | --- |
| 应用内嵌 WebView 拦截回调 | ❌ 范围大、要动主进程窗口、Last.fm 无可靠回调点 |
| 起本地 HTTP server 等回调 | ❌ 端口/防火墙/单实例问题，纯负担 |
| **两段按钮 + 外部浏览器** | ✅ 采纳：既有 `appUtil.shell.openExternal` 桥接可复用，零新增 IPC |

> 「我已授权」由用户手动点，因为桌面端拿不到浏览器授权完成的信号。
> 授权是**一次性**动作，连上后 `sk` 长期有效，日常无感。

### 2.3 网络请求放哪一层

| 方案 | 取舍 |
| --- | --- |
| 主进程 `net` + 新增 IPC 桥接 | 更「正统」，但要动 preload / contextBridge / 类型，范围大 |
| **renderer 直连 axios** | ✅ 采纳：项目已有先例（`audio-recognition` 直接 POST audd.io、RemoteThemes axios.get 远程主题），主窗口 `webSecurity: false` 不受 CORS 限制 |

### 2.4 签名算法（Last.fm 2.0）

`api_sig = MD5( 按参数名字典序拼接 "key"+"value" … + api_secret )`，
**排除** `format`、`callback` 与 `api_sig` 自身；返回 32 位小写 hex。

MD5 不能在 `pure.ts` 里做（零依赖约束），因此：

- `pure.ts` 只产出**待签名字符串**与**完整参数表**（纯数据）；
- `client.ts` 注入 `md5()`，用 `crypto-js`（已装，含 `@types`）计算，renderer 可用
  —— **不能用 `node:crypto`**：上一轮真机实测 `contextIsolation` 下 main world
  取不到 `require/process/module`。

---

## 3. 架构与数据流

```
src/renderer/core/lastfm-scrobbler/
├── pure.ts          零依赖：签名串 / 参数构造 / 响应解析 / scrobble 判定 / 状态机
├── pure.test.ts     node:test 全覆盖（含每个具名值导出的直接断言）
├── client.ts        可注入 { postForm, md5 } 的 API 客户端（只 import ./pure）
├── client.test.ts   注入 mock，验证签名与请求参数、解析、错误
└── index.ts         运行时服务：订阅事件 → 驱动状态机 → 调 client
```

**旁路数据流**（不改播放器）：

```
trackPlayer.on(MusicChanged)  ─┐
trackPlayer.on(StateChanged)  ─┼→ 纯状态机 advance(state, event) → 动作列表
trackPlayer.on(ProgressChanged)┘        │
                                       ├─ "nowPlaying" → client.updateNowPlaying()
                                       └─ "scrobble"   → client.scrobble()
AppConfig.onConfigUpdate ──→ 热启停（凭据/开关变了不重启应用）
```

状态机放在 `pure.ts`，`index.ts` 只剩胶水：把枚举映射成 `isPlaying` 布尔、
把动作送给 client。**判定逻辑零依赖、可穷举边界**。

### 3.1 scrobble 阈值（Last.fm 官方规则，落进 pure.ts）

一首歌只有同时满足才提交：

1. 时长 > **30 秒**；
2. 已播放 ≥ `min(时长 / 2, 240 秒)`（一半或 4 分钟，取较早者）；
3. 每首只提交一次（`scrobbled` 标记）。

「已播放」按 `ProgressChanged` 的 `currentTime` **增量**累计，且只在
`PlayerState.Playing` 下累计。进度跳变（seek / 循环 / 换源）判定：

- `delta <= 0` 或 `delta > 2s` → 判为跳转，**只更新基准、不计入时长**
  （防止拖进度条刷 scrobble）；
- 正常播放每拍几百毫秒，累计到阈值即触发一次提交。

切歌时若上一首已达标但未提交（进度事件恰好没打到），补一次 flush。

### 3.2 参数表（POST form-urlencoded 到 `https://ws.audioscrobbler.com/2.0/`）

| 方法 | 参数 |
| --- | --- |
| `auth.getToken` | `method, api_key, format=json, api_sig` |
| `auth.getSession` | `method, api_key, token, format=json, api_sig` |
| `track.updateNowPlaying` | `method, artist, track, album?, duration?, api_key, sk, format=json, api_sig` |
| `track.scrobble` | `method, artist[0], track[0], timestamp[0], album[0]?, duration[0]?, api_key, sk, format=json, api_sig` |

`timestamp[0]` 用**开始播放的 UNIX 秒**（状态机 `startedAt`），不是提交时刻。
`album` / `duration` 为空则不下发该字段（可选参数不参与签名）。

---

## 4. 配置（AppConfig）

新增 5 个字段，默认全关/空串（**不内置任何真实凭据**）：

| key | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `lastfm.enabled` | boolean | `false` | 总开关 |
| `lastfm.apiKey` | string | `""` | 用户申请 |
| `lastfm.apiSecret` | string | `""` | 用户申请，参与签名 |
| `lastfm.sessionKey` | string | `""` | 授权所得（或手填） |
| `lastfm.username` | string | `""` | 授权返回，仅用于 UI 展示连接状态 |

`apiSecret` / `sessionKey` 输入框用 `type="password"`。
与项目既有 token 一样**明文存本地配置**——见 §7 风险与 dev/prod 说明。

---

## 5. UI（设置 → 网络）

参照 `WebServerSettingItem`，做一个**自包含** `LastFmSettingItem`，
插在 `Network` 页末尾，不改路由表、不改 `section_name`：

- 启用开关（`CheckBoxSettingItem`）；
- API Key / API Secret 输入（`InputSettingItem`，secret 用 password）；
- 连接状态行：未连接 / 已连接为 `username` / 待授权（拿到 token 后）；
- 三个按钮：`连接 Last.fm`（getToken + 打开浏览器）、
  `我已授权`（getSession）、`断开`（清空 sk/username）；
- 兜底：可直接粘贴 `sessionKey` 的输入框；
- 提示文案：引导到 `https://www.last.fm/api/account/create` 申请 Key/Secret；
- 全部反馈走 `react-toastify`。

三语文案 `settings.network.lastfm_*`，按既有教训用 `git show HEAD:` 的
LF 原文**精确字符串插入**，禁止 `JSON.stringify` 全文件重写（会触发 CRLF 全 diff）。

---

## 6. 验证方式

| 层次 | 手段 | 期望 |
| --- | --- | --- |
| 纯逻辑 | `pure.test.ts` | 签名串、参数表、解析、阈值边界、状态机跳变/去重全覆盖；每个具名导出被直接断言 |
| 客户端 | `client.test.ts` | 注入 mock `postForm/md5`：验证 `api_sig` 正确、四个方法参数表、错误响应 |
| 链路 | `scrobble-chain.test.ts` | `registerHooks` 加载**真实 `index.ts`**，mock trackPlayer/AppConfig/axios/crypto，验证「切歌→nowPlaying→播放达标→scrobble」且不重复 |
| 静态 | `npm test` / `tsc --noEmit` / `eslint ./src` / `verify:conventions` | 全过、0 error；新增 pure 通过第 5 项导出覆盖检查 |
| 产物 | `package` + `deploy:portable` | EXIT=0，产物含新模块 |
| 真机 | `verify:desktop` / `verify:isolation` | 7/7、13/13（回归：确认旁路监听没影响播放） |
| 隐私 | 扫描入库文件 | 无真实 Key/Secret/SessionKey、无本机绝对路径 |

**真机无法验证 Last.fm 真实网络往返**（需要用户自己的凭据），如实标注；
可验证的是「请求参数与签名符合协议」+「播放器事件链路不回归」。

---

## 7. 风险、dev/prod 与常见坑

| 风险 | 说明 / 缓解 |
| --- | --- |
| 凭据明文落盘 | 与 `lyric.recognition.token` / `webServer.token` 一致，属本地单用户桌面应用既有模型；UI 用 password 遮挡。**不在仓库放任何真实凭据**，隐私扫描兜底 |
| 无离线补传 | 首版仅内存会话；断网/未连接时静默跳过，不排队。后续可加持久队列（独立变更） |
| 元数据脏 | `artist/title` 原样上报，可能含「歌手 - 歌名」等不规范值；首版不做清洗，避免误改用户数据 |
| 进度跳变刷时长 | `delta > 2s` 判为 seek 不计入；倍速播放会略偏高（可接受） |
| `contextIsolation` 下无 Node | MD5 必须用 `crypto-js`，不能用 `node:crypto`（上一轮真机实测结论） |
| CORS | 主窗口 `webSecurity: false`，renderer 直连可行；若将来收紧 webSecurity（评估文档 §6 的首要残余风险），需改走主进程 `net` + IPC，**本功能独立变更处理** |
| i18n 全文件 diff | 用 LF 原文精确插入；`verify:conventions` 校验三语 key 一致 |
| 授权两步异步 | token 存在内存，重启应用即失效，需重新点「连接」；`sk` 持久化后长期有效 |

**dev / prod**：本功能无服务端，全是桌面客户端本地行为。
- dev：用户填自己的测试 Key/Secret（`last.fm/api/account/create` 可申请）；
- prod：同一套凭据，注意 Last.fm 要求 API Key 绑定应用信息，勿把 Secret 提交进任何仓库。

**回滚**：配置开关置 `false` 即完全静默；删掉 `bootstrap.ts` 的
`setupLastFmScrobbler()` 一行即断开旁路监听，其余模块零耦合。

---

## 8. 交付顺序

1. 设计文档（本文）→ 2. `pure.ts` + `pure.test.ts` → 3. `client.ts` + `client.test.ts`
→ 4. `index.ts` 服务层 + 链路测试 → 5. AppConfig 字段 → 6. UI + 三语
→ 7. 全套验证 → 8. 重新打包部署 + 真机 → 9. 审计报告 / 日志 / 提交推送。

一件事一个 commit，Gitee 按约定不动。
