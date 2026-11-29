# 网页版 iOS PWA 化实施计划

**Goal:** 把网页版部署到公网，在 iPhone 上用 Safari「添加到主屏幕」当本地 App 一样听歌。

**Architecture:** 前端复用桌面版组件树（`src/renderer/`），歌单存浏览器 IndexedDB（复用桌面版 Dexie 实现），
服务端做成**无状态**的 Node 进程：插件运行时 + 音源代理 `/api/proxy` + 主题包静态资源。
部署到免费 PaaS（Render / Fly.io），不挂持久卷。

**Tech Stack:** React 18 + TypeScript 5.0、Web Audio API、MediaSession API、Service Worker、Web App Manifest。

**Spec:** `docs/superpowers/specs/2026-11-30-web-ios-pwa-design.md`

## Global Constraints

- **服务端无状态**：歌单、封面、歌词、时长校正都在浏览器本地；服务端只做插件运行时 / 音源代理 / 主题包。
- **绝不为了可视化让音源播不出来**：不给 `<audio>` 加 `crossOrigin`，不动「全局音量 × 本地增益」模型。
- **`createMediaElementSource` 一旦调用，元素音频只能经由它到达扬声器**——必须接到 `destination`，且**只在同源时**才用。
- **新增文案必须同时补 `res/lang/zh-CN.json`、`en-US.json`、`zh-TW.json`**。
- **提交信息用英文 Conventional Commits**，一件事一个 commit；提交前跑 `npx tsc --noEmit` 与 `npm test`。
- **公网部署必须配 `MUSICFREE_PROXY_ALLOWLIST`**，否则是开放代理 = SSRF。

---

## 批次 5：歌单仓储切回 IndexedDB ✅

**做了什么**

- 移除 webpack 的 `@renderer/core/music-sheet/backend$` → `http.ts` 与 `@renderer/core/db/song-store$` → `song-store-http.ts` 别名，
  Web 端歌单改用桌面版 Dexie 实现（`backend/dexie.ts`）。
- 删除 `src/web/migrate.ts`；新增 `src/web/import-from-server.ts`
  （`GET /api/library/export` → `fromSnapshot` → 组装备份格式 → 写入本地 Dexie）。
- 新增 `src/renderer/core/music-sheet/server-import.ts`（桌面空实现）+ `src/web/server-import.ts`（Web 真实现）。
- 侧边栏「我的歌单」加「从服务器导入歌单」按钮。

**踩到的坑（重要）**

`config/webpack.web.config.ts` 里的 `resolve.alias` **精确匹配项从未生效**：
代码里的 import 用的是 `@/renderer/...` 前缀，而配置里写的是 `@renderer/...`；
且精确匹配与 `@renderer` 前缀匹配**并行竞争**，行为不稳定。

改为自定义 `WebModuleReplacementPlugin`（在 `normalModuleFactory.hooks.beforeResolve` 里按原始 request 字符串替换），
现 electron-log / local-music / server-import 三项替换均实测生效。

**另一条路走不通**：`NormalModuleReplacementPlugin` **不能跨目录替换**——
替换 `result.resource` 后 loader 匹配与依赖解析基准目录仍按原路径 → 报 `Module parse failed` 与 `Can't resolve './xxx'`。

**幂等性**：同名歌单**合并**而非新建；另配 `mergeDuplicateLocalSheets()` 清理历史重复。

**验证**：全新设备（清空 IndexedDB）自动导入 → 11 个歌单无重复；手动再导入仍 11 个；播放正常（src 走 `/api/proxy`）。

---

## 批次 6：PWA 化 ✅

**做了什么**

- `src/web/index.html`：`manifest` link、`theme-color`、`icon`、`apple-touch-icon`、
  `apple-mobile-web-app-capable`、`mobile-web-app-capable`、`apple-mobile-web-app-status-bar-style`、
  `apple-mobile-web-app-title`、`viewport-fit=cover`。
- 新增 `src/web/public/sw.js`：导航 network-first、静态资源 cache-first、`/api/**` 不缓存、跨域不碰。
- 新增 `scripts/generate-pwa-assets.js`：产出 `manifest.json`、`icons/*.png`、`sw.js`。
- 新增 `src/web/components/InstallPrompt.tsx`：iOS「添加到主屏」引导条（iOS 没有 `beforeinstallprompt`）。

**踩到的坑**

Service Worker **第一次注册就失败了**：`registerServiceWorker()` 挂在 `window.addEventListener("load", ...)` 上，
而 `start()` 里先 `await bootstrap()`——等到这里执行时 `load` 事件**早就触发过了**，监听器永远等不到。

修法：先看 `document.readyState === "complete"`，是就立即注册，否则才挂 load 监听器。
另外把 `cache.addAll(PRECACHE)` 改成逐个 `cache.add(...).catch()`——一个 404 不该让整个安装失败。

**已知限制**：PWA 图标只有 192×192（`sharp` 原生二进制不可用，没法生成 512×512 maskable）。
iPhone 主屏图标是 180×180，够用。

---

## 批次 7：iOS 专项 ✅

### 7.1 可视化策略 B 放宽到「blob 或同源」

新增纯函数模块 `src/renderer/core/visualization/analysis/media-origin.ts`
（`isSameOriginMedia(src, baseUrl, pageOrigin)`，零依赖、可 `node:test` 直测）。

判定规则：

| 音源 | 判定 | 理由 |
| --- | --- | --- |
| `blob:` | 同源 | blob URL 继承创建它的文档 origin |
| `data:` | 同源 | 内联数据，不污染 origin |
| http/https 且 origin 一致 | 同源 | 网页版的 `/api/proxy?url=...` 走这条 |
| 页面 origin 不透明（`"null"`） | 不同源 | `file://` 之类没法比较 |
| 其他 | 不同源 | — |

**桌面端行为不变**：它直连 CDN（跨域）→ 仍正确落到「此音源无法可视化」。

### 7.2 iOS 静音防护（分析器里最要命的一条）

`createMediaElementSource` 之后，元素的音频**只能**经由它到达扬声器。
而 **AudioContext 处于 `suspended` 时，接上 `destination` 的元素源节点不会出声**——
等于「为了让可视化有数据，把播放器搞哑了」。

所以策略 B 改成：**context 必须已经 `running` 才接管**。
还没 running 就先记在 `pendingElementSource` 上，状态保持 `idle`（不是 `unsupported`），
等 context 恢复后再补接——`readFrame()` 每帧兜底检查一次。

### 7.3 MediaSession 锁屏控制

新增 `src/renderer/core/track-player/media-session.ts`，把散落在
`audio-controller.ts` 与 `track-player/index.ts` 里的裸调用收拢：

- `setupMediaSessionHandlers()`：注册 play / pause / stop / nexttrack / previoustrack /
  seekbackward / seekforward / seekto。**每个动作单独 try/catch**——
  iOS Safari 只认前四个，`seekto` 一类会抛 `NotSupportedError`，
  一锅端 try/catch 会把同一批里能用的动作也搭进去。
- `setMediaSessionMetadata()`：锁屏上的标题 / 作者 / 封面。
  **`artwork.src` 必须是绝对地址**——webpack 打包出来的是 `/static/media/xxx.jpg`，
  相对路径在 iOS 上取不到图，锁屏显示成空白。
- `updateMediaSessionPosition()`：锁屏进度条 + 拖动定位。

### 7.4 音频解锁

新增 `src/web/audio-unlock.ts`：在**第一次用户交互**（捕获阶段的
`pointerdown` / `touchstart` / `keydown`）时做两件事：

1. `audioAnalyzer.resume()`——iOS Safari 上**只有在用户手势里创建的 AudioContext**
   才可能直接进入 `running`，等到真正要分析时再建就晚了。
   为此 `resume()` 改成「上下文不存在就现在建」。
2. `trackPlayer.retryBlockedPlay()`——取源链路是异步的（要向服务端要地址），
   `play()` 落在手势之外可能被自动播放策略拒掉；拦下就记下来，
   下一次交互时重试。

**验证**：用 `delete HTMLMediaElement.prototype.captureStream` 模拟 iOS（Safari 完全不支持该 API），
实测可视化浮层正常出画面（0.93% 像素点亮）、无「此音源无法可视化」提示、
音频推进正常且未静音；MediaSession `playbackState` 随播放/暂停正确切换。

---

## 批次 8：移动端布局 ✅

桌面版的布局是「左侧固定 220px 侧栏 + 290px 歌曲信息 + 280px 其他按钮」，
在 390px 宽的手机上根本没法看。窄屏时改成：

- **底部 Tab 栏**（搜索 / 歌单 / 排行榜 / 热门歌单 / 设置）
- **抽屉侧栏**（从左边滑出，内容还是复用桌面版的 `SideBar`）
- **顶栏**藏掉 logo（142px 太占地方），换成菜单按钮
- **播放条**压缩：歌曲信息改成弹性宽度，只留「音量 / 播放列表」两个按钮

宽屏（桌面浏览器）保持桌面版布局，不渲染这些东西。

### 三个必须记住的坑

**1. 断点要在两处保持一致**

`src/web/mobile.ts` 的 `MOBILE_BREAKPOINT` 与 `src/web/styles.scss` 的
`@media (max-width: ...)` 必须同值，否则会出现「CSS 已切成移动端、JS 还按桌面版跑」。

**2. 抽屉必须用 portal 挂到 body 上**

主题包会给 `.body-container` 设 `z-index: 1`（三个自建主题包都这么干），
那会形成**独立的层叠上下文**——抽屉挂在里面就永远压不过播放条（4000）。
挂到 body 上才是根层级的比较。

**3. 网页版的覆盖样式要加 `html` 前缀**

样式是 style-loader 注入的，注入顺序 = 模块 import 顺序。
桌面版的组件样式（比如 Header 的 `.logo { display: flex }`）是在
网页版样式**之后**注入的，同特异性谁后谁赢。
加一层 `html` 把特异性抬到 (0,3,1) 才压得住。

### 顺带修掉的一个真 bug

**Service Worker 把语言包缓存住了** → 改了文案之后界面显示成原始的 i18n key
（`web.mobile_tab.search`）。`/lang/**` 现在也不走缓存，并清掉了旧缓存
（`CACHE_NAME` 升到 v2）。

### 验证

用临时大断点（2400px）模拟窄屏，实测：Tab 栏出现、侧栏收进抽屉、
菜单按钮打开抽屉、点遮罩关闭、点歌单跳转并自动收起抽屉、
Tab 栏点击跳转并高亮、播放条压缩成「信息 + 控制 + 音量/队列」。
恢复真实断点后桌面布局完全不受影响。

## 批次 9：部署准备 ✅

### 新增文件

| 文件 | 作用 |
| --- | --- |
| `Dockerfile` | 多阶段构建：构建阶段装全量依赖出产物，运行阶段只留生产依赖 |
| `.dockerignore` | 把 `release/`（几百兆）、`node_modules`、`out/` 排除出构建上下文 |
| `render.yaml` | Render 蓝图（Docker 运行时 + 健康检查 + 环境变量） |
| `fly.toml` | Fly.io 配置（含卷与自动停机） |
| `docs/web-deployment.md` | 部署指南：环境变量、插件怎么带过去、歌单怎么过去、排查表 |
| `src/server/proxy.test.ts` | 代理白名单的单测（域名后缀 / 后缀伪装 / 空表放行） |

### 服务端改动

- 新增环境变量 `MUSICFREE_BUILTIN_PLUGINS`：
  指向一个目录，里面的 `*.js` 会在首次启动时拷进数据目录。
  仓库里的 `plugins/` 被 `.gitignore` 忽略（第三方插件代码不入库），
  所以部署时要么把插件文件放进镜像，要么部署完用网页版的「插件管理」装一次。
- `isProxyAllowed()` 改成可以传白名单进去（默认仍读环境变量）——
  环境变量在模块求值时就固定了，不传参就没法单测。

### Docker 构建的两个坑

- **`npm ci` 必须加 `--ignore-scripts`**：
  `better-sqlite3` / `sharp` 要编译原生模块（slim 镜像里没有编译工具链），
  `electron` 的二进制有几百兆 —— 网页版三样都用不上。
- **`plugins/` 在仓库里不存在**（被 gitignore），
  `COPY --from=builder /app/plugins` 会因为源路径不存在而失败。
  构建阶段补一句 `mkdir -p plugins` 就行。

### 已验证 / 未验证

- ✅ 内置插件播种：临时数据目录 + 2 个插件 → 服务端日志「已导入 2 个内置插件」，
  插件加载完成、目录里文件到位
- ✅ 代理白名单：白名单外 → 拦下；白名单内的子域 → 放行；
  `music.126.net.evil.com` 这种后缀伪装 → 拦下
  （注意上游自己的 403 也会被原样转发，判定要靠响应体）
- ✅ **镜像目录布局**：本机没有 Docker，于是按 Dockerfile 的相对结构
  （`out/web-server` / `web-dist` / `res` / `themepacks` / `plugins` / `data`）
  在临时目录搭了一份，用 Dockerfile 里那套环境变量跑起来，
  9 项全通过：health / SPA 首页 / manifest / sw.js / 图标 / 语言包 /
  主题包列表 / 内置插件播种 / 内置主题播种（靠 `__dirname/../../themepacks` 解析）
- ⚠️ **`docker build` 本身仍未实测**（本机没装 Docker）——
  但上面那次模拟已经覆盖了 Dockerfile 里最容易出错的部分（目录布局 + 环境变量 + 种子逻辑）。

### 模拟时踩出来的硬约束

**运行期必须能解析到 `node_modules`。**
服务端 bundle（`config/webpack.server.config.ts`）把第三方包一律留在外部引用
（插件运行时要用一张假的 require 表在运行时 require 这些包，打包进去反而会坏），
所以镜像里 `npm ci --omit=dev` 产出的 `/app/node_modules` 不能省。
bundle 在 `/app/out/web-server/`，Node 往上找 `/app/node_modules` 正好找到。

第一次跑模拟时直接报 `Cannot find module 'rimraf'` —— 就是漏了这一层。

### 部署形态的最终选择

用户定了三件事：**Render 免费层**、**自己点后台**、**插件入库**。

于是插件副本从「部署时手动拷」改成「跟着仓库走」：

- 新增 `deploy/plugins/`（10 个社区插件的 `.js`），入库
- Dockerfile 改成 `COPY deploy/plugins ./plugins`，
  服务端启动时自动拷进数据目录（`MUSICFREE_BUILTIN_PLUGINS` 那套机制不变）
- `.gitignore` 里 `plugins` 那条不带斜杠 → git 在**任意层级**匹配目录名，
  必须显式 `!deploy/plugins/**` 把它重新包含进来
- `.dockerignore` 同样要开例外，否则构建上下文里没有

> 这些是第三方社区插件的代码，入库后仓库是公开的 —— 用户知情后选的。

### 部署布局验证脚本

本机没 Docker，所以加了个 `npm run verify:web-deploy`
（`scripts/verify-web-deploy-layout.js`）：按 Dockerfile 的结构在临时目录搭一份，
用 Dockerfile 里那套环境变量把服务端跑起来，逐个接口 + 种子逻辑验一遍。

它当场抓出一条硬约束：**运行期必须能解析到 `node_modules`**
（服务端 bundle 把第三方包留成外部引用），第一次跑直接报
`Cannot find module 'rimraf'`。

## 批次 9 之后的待办

- 在有 Docker 的机器上跑一次 `docker build` + `docker run` 验证镜像本身
- 部署到 Render，拿到公网地址
- 桌面版填上公网地址 → 推歌单 → iPhone 上「添加到主屏幕」实测
