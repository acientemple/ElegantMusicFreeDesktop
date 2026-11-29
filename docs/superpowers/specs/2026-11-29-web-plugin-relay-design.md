# 网页版插件调用中继设计

> 日期：2026-11-29
> 问题：网页版部署在海外，网易云 / 酷狗的接口对海外 IP 风控，导致「搜索完整播放版本」永远只有 QQ 音乐一个来源。

## 背景与实测

网页版部署在 Render 免费层（`region: singapore`，见 `render.yaml:21`）。
插件运行时在**服务端**（`src/server/`），浏览器通过 `POST /api/plugin/call` 调用插件方法
（`src/web/bridge.ts` → `src/server/index.ts`）。

网易云与酷狗都对海外 IP 做风控。2026-11-29 实测服务端调用三个实现了
`getMusicAlternatives` 的插件：

| 插件 | `search` | `getMusicAlternatives` | 原因 |
| --- | --- | --- | --- |
| 完整版搜索（网易云） | HTTP 500：`search/get: code=-462; cloudsearch/pc: code=-462; search/pc: code=-462; search/get/web: code=-462` | 0 条 | 网易云对海外 IP 的风控码 |
| 酷狗音乐 | 0 条 | 0 条 | 接口对海外 IP 不返回数据 |
| QQ音乐 | 30 条 | 2 条 | 正常 |

应用侧的逻辑是**没有偏心的**：`MusicAlternatives` 弹窗并发问所有支持
`getMusicAlternatives` 的插件再合并结果（`src/renderer/components/Modal/templates/MusicAlternatives/index.tsx:143-174`）。
另外两个源在服务端根本调不通，合并后自然只剩 QQ 音乐的条目，
界面上的来源标签也就全是「QQ音乐」。

> 结论：这是**故障放大**的结果，不是选择逻辑的问题。

## 试过但走不通的方案

| 方案 | 结论 | 证据 |
| --- | --- | --- |
| 把调用转给中国境内的第三方聚合 API（落月API / GD音乐台 / Meting） | 落月API 的搜索端点未找到（`/v2/music/*/search`、`/music/*/song/search` 均 404）；GD音乐台 `types=search` 全部 503；Meting `type=search` 返回 `unknown type` | 2026-11-29 实测 |
| 换一个中国境内的 PaaS | Render / Fly.io 都没有中国大陆区域 | — |
| 用「把你的歌单带走」插件的 `playlistout-api.lengxiqwq.com` | 该 API 只解析歌单链接（`type=playlist`），不按歌名搜单曲 | `deploy/plugins/JlrC9ftRUeRZrd3TfiRkq.js:1483` |
| 服务端加出站代理 | 没有可用的代理；代理本身也是从同一个新加坡 IP 出去 | — |

## 方案：桌面端中继

用户自己的桌面端在国内，插件**全都正常**。所以让桌面端向服务端登记，
服务端遇到本地跑不出结果的插件调用时，把任务交回桌面端执行。

```
┌─ iPhone Safari（PWA）────────────────────────────┐
│  浏览器 → POST /api/plugin/call                   │
└───────────────────────┬───────────────────────────┘
                        │ 同源 /api/*
┌─ Node 服务端（Render / 新加坡）────────────────────┐
│  ① 本地执行插件（ipcRenderer.invoke）              │
│  ② 结果为空 / 报错 → 任务入队，等桌面端            │
│     GET  /api/relay/poll    ← 桌面端长轮询          │
│     POST /api/relay/result  ← 桌面端回传            │
└───────────────────────┬───────────────────────────┘
                        │
┌─ 用户自己的桌面端（国内）───────────────────────────┐
│  登记 POST /api/relay/register                      │
│  领任务 → PluginManager.callPluginDelegateMethod    │
│         → POST /api/relay/result                    │
└──────────────────────────────────────────────────────┘
```

### 关键取舍

| 决策 | 选择 | 理由 |
| --- | --- | --- |
| 本地与中继的先后 | **本地优先，中继兜底** | 桌面端开着时也不会给每次调用都加延迟；只有真正需要时才多走一跳 |
| 触发中继的条件 | 本地**报错**或返回**空**（`null` / `[]` / `{data: []}`） | 网易云是抛错、酷狗是返回空，两种都要覆盖 |
| 任务存放 | **服务端内存** | Render 免费层 `/data` 每次重启清空，任务本就不该跨重启存活 |
| 浏览器侧改动 | **零** | `src/web/bridge.ts` 已经统一收敛到 `POST /api/plugin/call`，中继在服务端内部透明完成 |
| 鉴权 | `MUSICFREE_RELAY_TOKEN`（可选） | 服务端配了就必须带对；没配则与现有的歌单库接口一致（自用部署的既有现状） |

### 已知限制

1. **桌面端必须开着**。用户只用 iPhone、PC 关着时，中继不可用，
   网页版退回「只有 QQ 音乐」。这是这条路线的固有代价。
2. **Render 免费层 15 分钟休眠**。桌面端的长轮询会不断唤醒服务端，
   反而可能让实例不再休眠；出站带宽也占 5GB/月 的额度。
   轮询间隔设成 2~5 秒，且只在有任务时才真正产生流量。
3. **歌单库接口无鉴权**是既有缺口（`src/server/library/routes.ts` 校验只有
   `snapshot.sheets` 必须是数组），本设计不扩大它，但也借机记录下来。

### 与自动换完整版的关系

自动换完整版（`src/renderer/core/music-full-version/index.ts`）走的是同一条
`getMusicAlternatives` 链路，所以中继一通，自动换完整版也一起恢复 ——
不用另外改。

## 实施

| 文件 | 动作 |
| --- | --- |
| `src/server/relay.ts`（新） | 任务队列 + 三个 HTTP 路由（register / poll / result）+ 鉴权 + `relayPluginCall` |
| `src/server/index.ts` | 挂载中继路由；`/api/plugin/call` 里本地失败时转中继 |
| `src/renderer/core/web-relay/index.ts`（新） | 桌面端中继客户端：登记 → 长轮询 → 本地执行 → 回传 |
| `src/renderer/document/bootstrap.ts` | 启动中继客户端 |
| `src/types/app-config.d.ts` / `src/shared/app-config/default-app-config.ts` | 新增 `webServer.token` |

## 验证

1. 桌面端开着 → 服务端 `search` 网易云插件 → 返回非空（桌面端代跑的结果）
2. 桌面端关掉 → 服务端 `search` 网易云插件 → 回到 `-462` / 0 条（行为不变）
3. 网页版「搜索完整播放版本」弹窗 → 来源标签出现「完整版搜索」「酷狗音乐」而不只是「QQ音乐」
4. 桌面端关机后网页版仍能用（QQ 音乐照常）

## 附带修的其它问题

同批发现并修掉的：

- **移动端播放模式按钮消失**：网页版的窄屏样式把 `.music-extra` 里除音量 / 播放列表外的
  按钮全部 `display: none`，播放模式（循环 / 单曲 / 随机）被一起藏掉了。
- **iOS 锁屏/黑屏控制不了播放**：`<audio>` 元素是 `new Audio()` 造的游离元素，不在 DOM 里。
  iOS 会把它当成可回收的后台资源，锁屏与控制中心也拿不到 Now Playing 条目。
  改成挂到 `document.body` 并带 `playsinline`。
- **移动端「播放 / 添加」按钮文字竖排**：歌单页的操作区是左右并排布局，
  窄屏下 280px 的搜索框把按钮挤成了一字一行。
