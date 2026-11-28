# MusicFree Desktop 的 Web 化设计

日期：2026-11-28
状态：设计已确认，阶段 1 待实施
关联：`docs/superpowers/specs/2026-11-27-full-version-auto-replace-and-lyric-search-design.md`（插件运行时与检索逻辑）

## 已确认的决策（2026-11-28）

| 决策项 | 选择 | 影响 |
| --- | --- | --- |
| 目标形态 | Web 站点，浏览器里用 | 桌面版继续保留，两套并存 |
| 数据层 | **先存浏览器本地（Dexie 原样保留）**，以后再迁服务端 | 服务端**不需要数据库**，不需要处理事务降级 |
| 使用者 | **只有自己用，先不做登录** | 服务端**不需要鉴权与用户隔离**；代理白名单可按单用户场景从简 |

由此，阶段 1 的服务端职责收敛为三件事：

1. **插件运行时**（跑现有插件，替代 Electron 主进程）
2. **音源代理**（复用 `request-forwarder.js`，解决 CORS 与带 header 音源）
3. **静态托管**（前端 bundle + 主题包 + 语言包）

服务端**无状态**，可直接水平扩展；数据永远在浏览器里（IndexedDB）。
需要注意的是：**清浏览器数据会丢歌单**，这是阶段 1 已知并接受的代价，
阶段 2 迁服务端存储时才会解决。

## 目标

把 MusicFree Desktop 改造为**可以在浏览器里使用的 Web 站点**，部署到服务器运行。

## 结论先说

**可行，但这是「移植」而不是「部署」。**

三个决定性的好消息（都已逐行核实）：

1. **渲染进程的业务代码从不直接碰 Electron。**
   全仓库 `window["@shared/..." ]` 只有 **12 处**，且**全部**在 `src/shared/*/renderer.ts` 这层适配器里
   （`app-config` / `global-context` / `i18n` / `plugin-manager` / `service-manager` / `short-cut` /
   `themepack` / `utils` / `window-drag` / `message-bus`×2 / `window-resize`）。
   业务代码一律 `import X from "@shared/xxx/renderer"` 走模块 API。
   → 把这 12 个适配器换成 HTTP/WS 客户端，**其余渲染进程代码一行不用改**。

2. **插件运行时是纯 JS。**
   `src/shared/plugin-manager/main/plugin.ts` 用 `new Function` 包装插件，
   给它们一张假的 `require` 表（cheerio / crypto-js / axios / dayjs / big-integer / qs / he /
   webdav / @react-native-cookies/cookies / musicfree/storage）。
   **这张表里全是 npm 包，没有一个是 Electron 专属**，Node 服务可直接 import。
   插件代码本身对 electron 的依赖只有 **2 处 `app.getVersion()`**；
   `plugin-methods.ts`（654 行）**零 electron import**。

3. **音源转发服务本来就是独立 Node 进程。**
   `res/.service/request-forwarder.js` 是一个纯 `http` 模块的代理服务器（默认端口 52735，
   占用则 +1 重试），接口是 `GET /?url=&method=&headers=`，响应带 `Access-Control-Allow-Origin: *`。
   → Web 版把它挂到服务端同源路径即可，浏览器 `<audio>` 直接引用。

4. **渲染进程几乎没有 Node 依赖。**
   `src/renderer/**` 里直接 `import ... from "fs" | "path" | "child_process" | "os"` 的地方是 **0 处**；
   唯一的 Node 依赖是 preload 暴露的 `window.path`（`src/preload/common-preload.ts:15`），
   全仓库**只用了 6 处**。换成 `path-browserify` 或手写 20 行即可彻底脱离 Node。

代价：数据层、多用户鉴权和「桌面专属功能」需要处理（见下）。

## 目标架构

```
┌─────────────────────────────────────────────┐
│ 浏览器（沿用现有 src/renderer 代码）          │
│   React 18 + 自研 Store + HTMLAudioElement    │
└───────────────┬─────────────────────────────┘
                │ REST（命令） + WebSocket（事件推送）
┌───────────────▼─────────────────────────────┐
│ Node 服务端（新增 src/server/）               │
│   ├─ 插件运行时   复用 plugin.ts + 现有插件    │
│   ├─ 音源代理     复用 request-forwarder.js    │
│   ├─ 数据 API     可选：SQLite（见「数据层」）  │
│   ├─ 静态资源     前端 bundle + 主题包          │
│   └─ 鉴权         可选：多用户隔离              │
└─────────────────────────────────────────────┘
```

## 分层盘点

### A. 直接可搬（零改动）

| 内容 | 位置 | 备注 |
| --- | --- | --- |
| 播放控制器 | `src/renderer/core/track-player/` | 纯 `HTMLAudioElement`，HLS 走 hls.js，浏览器原生支持 |
| 完整版检索纯逻辑 | `src/renderer/core/music-full-version/{pure,search}.ts` | **零运行时依赖**，`node:test` 可直接加载 |
| 可视化分析 | `src/renderer/core/visualization/` | 对数频段映射、节拍检测、主题色解析，纯计算 |
| 卡拉OK 打分/混音 | `src/renderer/core/karaoke/{scorer,mixer}.ts` | Web Audio API，浏览器原生支持 |
| 智能歌词 / MV / 时长校正 | `src/renderer/core/{smart-lyric,music-mv,music-duration}/` | 纯逻辑，插件调用走适配层 |
| UI 组件与主题 | `src/renderer/components/`、`themepacks/` | CSS 变量体系不变 |
| 音源代理 | `res/.service/request-forwarder.js` | 纯 Node，零 Electron 依赖 |

### B. 接口不变、换实现

| 模块 | 现状 | Web 版做法 |
| --- | --- | --- |
| `src/shared/*/renderer.ts`（12 个文件） | `window["@shared/x"]` contextBridge | 改成 HTTP/WS 客户端，**导出的 API 形状保持不变**；`onXxx` 回调改为 WS 消息订阅 |
| `src/renderer/core/music-sheet/backend/index.ts` | Dexie 直读直写（17 个函数） | 换成 HTTP API 调用（`backend` 层就是为此预留的仓储层） |
| `src/renderer/utils/user-perference.ts` | IndexedDB + localStorage | 同上 |
| `window.path`（preload 暴露） | `src/preload/common-preload.ts:15` | `path-browserify` 或手写 polyfill（仅 6 处调用点） |

**为什么改动能收敛到这么小**：渲染进程通过 `@shared/xxx/renderer` 别名导入共享层，
全仓库共有 **151 处**这样的引用，但它们调用的都是适配层导出的模块 API，
**没有一处直接摸 `window["@shared/..."]`**（唯一的直连点在 `components/WindowResize/index.tsx:22`，
而窗口缩放在 Web 版要砍）。
只要适配层保持**同名同形状**，这 151 处**一行都不用改**。

`music-sheet` 已经做了 frontend/backend 拆分（`backend` 只管读写、`frontend` 是 store 门面），
数据层换后端的成本因此可控。

### C. 桌面专属：建议砍掉或重做

| 功能 | 主要文件 | 处理 |
| --- | --- | --- |
| 主窗口 / 托盘 / 任务栏缩略图 | `src/main/tray-manager/`、`src/common/thumb-bar-util.ts` | 砍 |
| 窗口置顶 / 自由缩放 | `src/shared/window-resize/`、`src/renderer/components/WindowResize/` | 砍 |
| 桌面歌词 / 迷你模式独立窗口 | `src/renderer-lrc/`、`src/renderer-minimode/` | 重做为页内面板或独立页面 |
| 可视化独立窗口 | `src/renderer-visualization/` | 重做为页内 canvas |
| 全局快捷键（主进程） | `src/shared/short-cut/main.ts` | 只保留页内快捷键（hotkeys-js 那套） |
| 应用内自动更新 | `src/main/updater/` | 砍（改由构建/部署负责版本） |
| 便携重定向 / 安装器 | `src/main/index.ts` portable 逻辑、`release/installer/` | 砍 |
| 本地音乐 / 下载器 | `src/renderer/core/local-music/`、`downloader/` | 砍（浏览器不能直接写文件系统） |
| Windows 原生模块 | `src/main/native_modules/TaskbarThumbnailManager/` | 砍 |
| `sharp` / `better-sqlite3` | 仅出现在 win32 分支与死代码里 | 砍 |

平台耦合点的核查结论（详见代码引用）：
- `src/common/thumb-bar-util.ts:76` 有 `process.platform !== "win32"` 早退 → Windows 原生模块在非 Windows 上**不会加载**
- `sharp` 只在同一个 Windows 分支里用（`thumb-bar-util.ts:111`）→ 不会碰到 win32 预编译 `.node`
- `better-sqlite3` 只出现在 `db` worker 与 `@shared/database`（死代码，全仓库零引用）
- 实际启动的 webworker 只有 `downloader` 和 `local_file_watcher`，都是纯 Node

## 插件运行时的移植

electron 依赖很少，逐条如下：

| 位置 | 现状 | 替换 | 量 |
| --- | --- | --- | --- |
| `plugin.ts:103,108` | `app.getVersion()`（2 处） | 读服务端 package.json / 环境变量 | 小 |
| `plugin.ts:104` | `AppConfig.getConfig("normal.language")` | 服务端配置 | 小 |
| `polyfill/storage.ts:15,30` | `app.getPath("appData")`（2 处） | 服务端数据目录（`MUSICFREE_DATA_DIR`） | 小 |
| `polyfill/react-native-cookies.ts:1,23,35,49` | `session.defaultSession.cookies`（electron） | 自建 cookie jar 挂到 axios | **中** |
| `plugin-manager/main/index.ts:74-83` | `app.getPath("userData")`（插件目录） | 服务端插件目录 | 小 |
| `plugin-manager/main/index.ts:88-116` 等 | `ipcMain.handle(...)`（约 6 个） | HTTP 路由 | 小 |

**关于 cookie polyfill**：这是插件侧唯一有真实风险的点。
但插件用的 axios 表项（`plugin.ts:30`）是**主进程同一个 axios 实例**，
只要服务端给 axios 挂上 cookie jar，插件代码基本无感。
需要逐个验证依赖登录态的插件（网易云 VIP 等）。

**关于插件生命周期**：本仓库**没有** `onLoad` / `onConfig` 回调。
用户变量是**惰性读取**的（`plugin.ts:96-101` 每次调用现取 `private.pluginMeta`），
插件方法调用是 `plugin.methods[method]?.apply?.({ plugin }, args)`（`index.ts:198`）。
所以 Web 版不需要补任何生命周期钩子，保持「渲染进程 → HTTP → Node → plugin.methods」即可。

**关于插件安装**：Web 版只保留 URL 安装，去掉本地文件安装（`index.ts:301-317` 的 `fs.readFile` 分支）。

**关于插件目录与热重载**：主进程靠 `chokidar` 监听插件目录（仅开发模式）。
Web 版改成「服务端提供插件列表接口 + 前端轮询/WS 推送变更」。

## 音源与 CORS

现有链路：

```
插件 getMediaSource → {url, headers}
  → ServiceManager.RequestForwarderService.forwardRequest
  → http://127.0.0.1:52735/?url=...&method=GET&headers={...}
  → request-forwarder.js 转发，浏览器/播放器拿到同源流
```

Web 版：同一个代理脚本挂到服务端同源路径（如 `/api/proxy?url=...`），
前端 `forwardRequest` 改成拼这个地址。好处：

- 同源，无 CORS 问题
- 带 header 的音源（MV 普遍要 Referer）能正常走
- 现有 `<audio>` / `<video>` 元素逻辑不用改

⚠️ **必须限制开放代理**：现脚本对任意 url 转发，服务端暴露出去就是 SSRF 跳板。
需要加域名白名单 + 鉴权 + 限流。

## 数据层：两个方案（需要拍板）

### 方案 A：数据留在浏览器（Dexie 原样保留）

- 优点：零数据迁移，最快出可用版本；服务端无状态，易水平扩展
- 缺点：换设备数据没了；服务端插件看不到用户歌单；多用户之间不隔离

### 方案 B：数据搬服务端（SQLite）

- 优点：跨设备、账号体系、多用户隔离；服务端能做定时抓取/无人值守任务
- 缺点：要重写 `music-sheet/backend/index.ts` + `user-perference`；需要登录鉴权

**建议先 A 后 B**：阶段 1 用 A 打通闭环，阶段 2 再迁 B（仓储层接口干净，迁移成本可控）。

**方案 B 的核心技术风险：事务语义降级。**
`musicSheetDB.transaction("rw", ...)` 在 `music-sheet/backend/index.ts`（`:179-188,283-302,370-393,454-491,548-588`）
和 `core/link-lyric/index.ts`（`:44-77,99-105,128-165`）里被广泛使用，
跨表原子性（先写 musicStore 再写 sheets 的引用）在远程 API 下不成立。
改造思路是「保留 Dexie 的 `Table` API 形状，把实现换成 HTTP」，
调用点几乎不用改，但**事务要降级成串行 await**，并发写同一张歌单可能丢更新 —— 这是必须专门处理的点。

另一个方案是**服务端直接暴露 SQLite over WebAssembly**（如 `sql.js` + 服务端同步），
能保住事务语义，但复杂度明显更高，不建议作为第一版。

**其他数据层细节**：
- `localMusicStore` 表在 Web 版整体砍掉（浏览器没有文件系统）
- `user-perference.ts` 里的小值走 `localStorage`（`repeatMode` / `volume` / `speed` 等），
  **可以原样保留**在浏览器里，不必上服务端
- `src/renderer/core/db/` 下只有 `music-sheet-db.ts` 一个文件，没有第三个库
- `IUserPreference.IDBType.pluginMeta` 是死类型（实际走 `config.json` 的 `private.pluginMeta`）

## 分阶段实施

| 阶段 | 内容 | 产出 |
| --- | --- | --- |
| 0 | 本设计文档 | — |
| 1 | **最小闭环**：服务端插件运行时 + 音源代理 + 前端适配层改造 + 前端可搜索/可播放 | 能在浏览器放歌的 Web 版 |
| 2 | 服务端存储 + 登录鉴权；多用户隔离 | 可对外提供服务、跨设备 |
| 3 | MV / 卡拉OK / 可视化 / 歌词面板 Web 化 | 本地定制功能在浏览器里也能用 |
| 4 | 部署：Docker 镜像 + 反向代理 + HTTPS + 代理白名单 | 服务器上跑的正式站点 |

### 阶段 1 的范围收敛（因「浏览器本地存储 + 单用户」决策）

服务端**不需要**数据库、不需要鉴权。必须实现的桥只有 5 个：

| 桥 | 用途 | 阶段 1 是否需要 |
| --- | --- | --- |
| `plugin-manager` | 搜索、getMediaSource、getMusicAlternatives、插件列表 | ✅ 必需 |
| `app-config` | 配置读写与变更推送 | ✅ 必需 |
| `i18n` | 三语文案 | ✅ 必需 |
| `service-manager` | 音源代理地址 | ✅ 必需 |
| `global-context` | 资源路径 | ✅ 少量（Web 版无 worker 路径） |

阶段 1 直接砍掉、不需要桥的：`message-bus`（多窗口）、`window-drag`、`window-resize`、
`short-cut`（页内用 `hotkeys-js`，不需要桥）、`themepack`（先用默认主题）、
`utils`（`fsUtil` / `dialogUtil` 桌面专属）、`logger`（直接用 console）。

### 阶段 1 的关键取舍

- **桌面版继续保留**，Web 版是并行的一个入口，不替换现有应用。
  适配层的平台相关部分拆出来单独放（见下），避免两份业务逻辑分叉。
- **主题包暂不支持**（阶段 3 再做）：现在主题 CSS 是 preload 读盘 + unzip 注入的，
  Web 版改成前端拉取需要额外一轮。
- **本地音乐、下载器阶段 1 不做**。
- **桌面歌词 / 迷你模式 / 可视化独立窗口阶段 1 不做**（可视化可先在页内出简版）。

## 构建与部署

- **前端**：复用 `config/webpack.renderer.config.ts` 的 rules 与 aliases
  （`@` / `@renderer` / `@shared` 等），新增一个 `target: "web"` 的 entry
  （现有配置没有 target，是 electron-renderer）；
  删掉 `renderer-lrc` / `renderer-minimode` / `renderer-visualization` 三个 alias（目录整体砍掉）
- **服务端**：新增 `src/server/`，用 esbuild/tsc 打成 Node 服务。
  插件运行时**不打包**（插件靠 `new Function` + 假 require 表，要能 require 到 cheerio/axios 等）
- **通道映射**：现有 `ipcMain.handle` 通道约 **40 个**（app-config 3、plugin-manager 6、utils 约 14、
  message-bus 4、i18n 2、short-cut 2、themepack 若干），用一张路由表统一映射成 REST/WS 即可
- **部署**：Docker（node:22-alpine + 预装插件运行时），Caddy/Nginx 反代

## Web 版反而更好的两点

1. **可视化成功率更高**：桌面版受限于「绝不碰主播放器的音频路径」，跨域直连只能降级
   （`src/renderer/core/track-player/controller/audio-controller.ts` 里的策略 A→B）。
   Web 版因为**所有音源都经同源代理**，`<audio>` 变成同源资源，
   `createMediaElementSource`（策略 B）始终可用。
2. **`navigator.mediaSession` 原生支持**：桌面版要靠 `audio-controller.ts:98,103,285,337` 自己实现，
   浏览器原生就有锁屏/耳机按键控制。

## 风险与取舍

1. **SSRF**：开放代理必须做域名白名单 + 鉴权，否则等于给外部开了跳板
2. **授权**：上游是 AGPL-3.0，但本仓库 `package.json` 写的是 `GPL` 且**没有 LICENSE 文件**。
   对外提供网络服务前必须确认授权条款；若是 AGPL，按第 13 条需向网络服务使用者提供修改版源码
3. **插件 cookie 依赖**：`@react-native-cookies/cookies` polyfill 依赖 electron session，
   替换后部分插件（网易云 VIP 等登录态插件）可能失效，需逐个验证
4. **多窗口能力丢失**：桌面歌词 / 迷你模式在浏览器里要重做成页内 UI
5. **本地音乐 / 下载**：浏览器不能直接写文件系统，这两块要么砍，要么改用
   File System Access API（仅 Chromium 系支持）
6. **首次加载体积**：桌面版把便携版产物塞进仓库的做法不适合 Web，产物应走构建流水线
7. **主题包**：现在是 preload 读盘 + unzip + 注入 CSS（`src/shared/themepack/preload.ts`），
   Web 版要改成前端拉取并注入（`themepack/main.ts` 是空壳，真实逻辑都在 preload 里）
8. **多用户 + 鉴权是全新工作量**：桌面版是单用户本地，Web 版从零开始

## 可以顺手清理的死代码

- `src/shared/database/*`（better-sqlite3，主进程零引用）
- `src/webworkers/db-worker*`（孤儿 worker，源码零引用）
- `src/renderer/core/music-sheet/frontend/index.old.ts`（已被 `index.ts` 取代）
- `IUserPreference.IDBType.pluginMeta`（零调用，实际走 config.json）

## 验证方式

- 单测：`pure.ts` / `search.ts` 等零依赖模块已有 `node:test` 覆盖，可直接复用
- 服务端：插件运行时用 Node 直接跑现有插件（不需要 Electron），逐个插件验证
  `search` / `getMusicAlternatives` / `getMediaSource`
- 前端：起本地服务 → 浏览器打开 → 搜索 → 播放 → 换歌 → 自动换完整版
- 端到端：沿用现有的 CDP 脚本思路（`tmp/cdp-*.mjs`），改成浏览器 DevTools 协议或 Playwright

## 阶段 1 落地记录（2026-11-28）

阶段 1 已经跑通，下面是实际落地的东西，与上文设计有出入的地方以本节为准。

### 新增文件

| 文件 | 作用 |
| --- | --- |
| `src/server/index.ts` | 服务端主体：插件运行时 + REST 接口 + 静态托管 + SPA 回退 |
| `src/server/proxy.ts` | 音源代理（`/api/proxy?url=&method=&headers=`），带域名白名单 |
| `src/server/stubs/electron.ts` | Electron 替身：`app` / `ipcMain` / `session.defaultSession.cookies` / `BrowserWindow` 等 |
| `src/server/stubs/electron-log.ts` | `electron-log/main` 替身 |
| `src/web/bridge.ts` | **HTTP 版 preload**：把 `window["@shared/xxx"]` 装成请求服务端接口的实现 |
| `src/web/index.tsx` / `app.tsx` | 前端入口与界面（搜索 → 列表 → 播放条） |
| `src/web/components/*` | 搜索栏、结果列表、播放条 |
| `src/web/stubs/electron-log-renderer.ts` | `electron-log/renderer` 替身（webpack alias） |
| `config/webpack.server.config.ts` / `config/webpack.web.config.ts` | 服务端与前端两套构建配置 |
| `scripts/build-web-server.js` / `scripts/build-web.js` | 构建脚本（仓库没装 webpack-cli） |

改动：`src/shared/plugin-manager/main/index.ts`（`callPluginMethod` 改公开、新增 `get delegates()`）、
`package.json`（新增 `build:web` / `build:web-server` / `start:web`）、`.gitignore`（忽略 `web-dist/`）、
三个语言包新增 `web.search` / `web.load_more`。

### 与原设计的偏差

1. **适配层没有拆两份**，而是用**同名同形状**的办法：`src/shared/*/renderer.ts` 那 12 个适配器
   一行没改，只要 `window["@shared/xxx"]` 的形状对得上就行。
   Web 版由 `src/web/bridge.ts` 在任何适配器被 import 之前把这些对象装好
   （所以 web 入口里 `./bridge` 必须排第一个 import）。
2. **没有引入 WebSocket**：插件列表用 5 秒轮询代替主进程的事件推送。
3. **阶段 1 的界面是另写的一套**，没有复用桌面版的 `src/renderer/components/**`：
   桌面版组件深度依赖窗口拖拽、缩放、主题包、下载器、本地音乐这些桌面专属能力，
   一次性全搬过来风险太大。业务逻辑（播放器控制器、完整版判定、歌单仓储、时长校正）是**原样复用**的。
4. **`utils` 桥还是要的**：`track-player` 里用到 `fsUtil.isFile`（判断是不是下载好的本地文件），
   Web 版给的是恒返回 `false` 的替身。

### 服务端接口

```
GET  /api/health              健康检查
GET  /api/plugins             插件列表（IPluginDelegate[]）
POST /api/plugin/call         调用插件方法 {hash, platform, method, args}
POST /api/plugin/uninstall    卸载插件
POST /api/plugin/install-remote | install-local | update-all
GET  /api/config              读配置
POST /api/config              写配置（浅合并）
POST /api/config/reset        重置配置
GET  /api/i18n/langs          可用语言列表
GET  /api/global-context      版本号等
GET  /api/proxy               音源代理（GET only）
GET  /lang/:code.json         语言包
GET  /*                       静态资源 + SPA 回退
```

### 命令

```bash
npm run build:web          # 前端 -> web-dist/
npm run build:web-server   # 服务端 -> out/web-server/index.js
npm run start:web          # 两个都构建并启动（默认 8787 端口）
```

环境变量：`PORT`（默认 8787）、`HOST`（默认 0.0.0.0）、`MUSICFREE_DATA_DIR`（默认 `~/.musicfree-web`）、
`MUSICFREE_PROXY_ALLOWLIST`（逗号分隔的域名后缀，不设则放行全部并打警告）、
`MUSICFREE_WEB_ROOT`、`MUSICFREE_RES_PATH`。

### 实测结论（2026-11-28）

- 服务端：10 个插件从桌面版 `%APPDATA%\MusicFree\musicfree-plugins` 自动复制过来并全部加载成功；
  `search` / `getMediaSource` / `getMusicAlternatives` 均返回真实数据。
- 浏览器：搜索「童年」出 30 条真实结果；播放走同源代理，`<audio>` 拿到 233.17 秒正片并正常推进。
- 自动换完整版：判定 → 检索（`getMusicAlternatives` 走 HTTP）→ 挑选 → 替换 → toast「已自动换成完整版」，
  全链路在 Web 版复现成功。
- 踩到的坑：代理最初把 `/api/proxy?url=...` 当成 `?url=...` 解析（`req.url.slice(1)`），
  所有音源请求 400；改为用 `new URL(req.url, base).searchParams` 才对。
  另外浏览器的 `referer` / `cookie` / `sec-*` 头不能原样转发给上游，已在代理里剔除。

