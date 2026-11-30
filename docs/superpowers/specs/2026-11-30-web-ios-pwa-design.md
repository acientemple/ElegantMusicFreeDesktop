# 网页版 iOS PWA 化设计

> 日期：2026-11-30
> 目标：把网页版做成可以「添加到主屏」的 PWA，在 iPhone 上像本地 App 一样听歌。

## 背景

阶段 3 已经让网页版具备桌面版的全部功能，网页版目前跑在 `http://127.0.0.1:8788/`，
只能在开发机上用。接下来的诉求是：**部署到公网，在 iPhone 上用 Safari 打开就能听歌。**

用户明确的选择：

| 决策项 | 选择 |
| --- | --- |
| 部署平台 | 免费 PaaS（Render / Fly.io） |
| 歌单存储 | 浏览器 IndexedDB |
| 使用范围 | 只自己用 |
| 手机端界面 | 底部 Tab 栏 + 抽屉侧栏 |

「歌单存浏览器」这个选择带来一个重要推论：**服务端可以做成完全无状态的**——
歌单、封面、歌词、时长校正这些都在浏览器本地，服务端只负责三件无状态的事：
插件运行时、音源代理、主题包静态资源。

这样部署到免费 PaaS 就不需要挂持久卷、不用担心重启丢数据。

## 目标形态

iPhone Safari 打开网址 → 「分享」→「添加到主屏幕」→ 桌面上出现 MusicFree 图标
→ 点开是**全屏无地址栏**的 App（不是 Safari 标签页）→ 锁屏能控制播放 → 切后台音乐继续放。

这才是「像本地软件一样体验音乐」的真实含义，关键词是 **PWA** 而不是「网页」。

## 架构

```
┌─ iPhone Safari（添加到主屏的 PWA）──────────────────┐
│  前端 web-dist                                        │
│    UI / 路由 / 弹窗（复用桌面端组件树）                 │
│    歌单 + 封面 + 歌词 + 时长  → IndexedDB（Dexie）      │
│    Service Worker：静态资源缓存，离线也能开壳            │
│    MediaSession：锁屏 / 控制中心里的播放控制             │
└───────────────────────┬──────────────────────────────┘
                        │ 同源 /api/*
┌─ Node 服务端（PaaS）─────────────────────────────────┐
│  插件运行时（new Function + 假 require）                │
│  音源代理 /api/proxy（伪造 Referer / UA，绕开防盗链）    │
│  主题包静态资源                                        │
└──────────────────────────────────────────────────────┘
```

## iOS / Safari 硬限制与对策

这一节是本设计的核心——**Safari 的能力边界决定了能做到什么程度**。

### 1. `HTMLMediaElement.captureStream()` 不支持 → 放弃策略 A

`captureStream()` 在 Safari / iOS Safari 至今（Safari 27.3 TP、iOS 26.6）**完全不支持**，
Baseline 被 Safari 阻塞自 2026 年 3 月
（[caniuse](https://caniuse.com/mdn-api_htmlmediaelement_capturestream)、
[web-platform-dx](https://web-platform-dx.github.io/web-features-explorer/features/capture-stream-audio-video/)）。

它是页内可视化采集频谱的唯一路径，所以 iOS 上策略 A 直接不可用。

**对策**：走分析器的策略 B（`createMediaElementSource`）。

策略 B 现在只允许 `blob:` 音源，理由是跨域会让整个播放器静音
（`createMediaElementSource` 之后，元素的音频只能经由它到达扬声器）。
但 **Web 端的音源是 `/api/proxy?url=...`，与页面同源**——同源不存在静音风险。

所以把策略 B 的判定从「只认 blob」放宽为「**blob 或同源**」，
Web 端就能在 iOS 上拿到频谱。桌面版走的是 CDN 直连（跨域），
判定不变，仍会正确落到「此音源无法可视化」。

注意：`createMediaElementSource` 对同一元素**只能调用一次**，调用后必须接到
`destination`，否则播放器永久静音。分析器里已经处理好了（复用 + 接回 destination）。

### 2. 必须 HTTPS

Service Worker、麦克风（卡拉OK / 听歌识曲）、`navigator.mediaDevices` 在 iOS 上都要求
安全上下文。PaaS 平台自带 HTTPS 子域名，直接满足。

### 3. 音频首次播放需要用户手势

iOS 禁止无手势的带声播放。播放条上的播放按钮就是那个手势。

分析用的 AudioContext 同理：本轮已经改成在用户点「可视化」按钮的真实手势里 `resume()`，
读帧时还会兜底重试。桌面版（Electron）没有这个限制，调用是安全的空操作。

### 4. 存储可能被驱逐 → 必须引导「添加到主屏」

Safari 标签页在 7 天不访问后会清掉 ITP 存储，IndexedDB 可能一起没。
**添加到主屏的 PWA 有存储豁免**，而且只有 PWA 形态才是全屏、无地址栏的。

所以应用内要给一个明确的「添加到主屏」引导（iOS 没有 `beforeinstallprompt`，
只能自己做一个带图示的提示条 + 引导用户走「分享 → 添加到主屏幕」）。

### 5. 后台播放限制多

iOS 对 PWA 的后台播放限制比原生 App 严格得多。可行的做法是 **MediaSession API**：
把曲目信息、播放/暂停/上下首、进度同步到锁屏和��制中心。这能拿到「像本地 App」的大部分体感。

不要承诺锁屏无限时长播放——那是 iOS 的系统级限制，不是应用能绕过的。

### 6. 没有系统级快捷键

`globalShortcut` 在浏览器里不存在，桌面端的全局快捷键在 Web 端是空实现。
这在手机上反而无所谓（物理键盘的场景本来就少）。

## 数据迁移路径（关键）

桌面版 Electron 的歌单在本地 Dexie；阶段 2 时 Web 版改成了服务端存储，
`src/web/migrate.ts` 负责把浏览器里的旧 Dexie 数据搬到服务端。

现在切回 IndexedDB：

- **同一 origin、同一数据库名** → 阶段 1 时代留在浏览器里的 Dexie 数据**还在**，
  切回 alias 后自动回来，不需要迁移。
- **但 iPhone 是全新浏览器**，它的 IndexedDB 是空的。
  iPhone 上的歌单来自服务端那份（2329 首歌，`source: desktop`）。

所以需要一条**「从服务端把歌单拉进本地」**的路：

1. `GET /api/library/export` → 拿到 `ILibrarySnapshot`
2. `fromSnapshot()` 转回内部结构（`sheets` + `musicStore`）
3. 把 ref 列表拼成完整歌曲数组，组装成应用自己的备份格式 `{ musicSheets: [...] }`
4. `BackupResume.resume(data, false)` → 走 `MusicSheet.frontend` 写入本地 Dexie

`BackupResume` 走的是 `MusicSheet.frontend` 抽象，**对两种后端都通用**，
所以这一步在切回 Dexie 之后天然成立。

另外，现成的「导出全部歌单 → 从文件导入歌单」（阶段 1 做的浏览器下载/选择实现）
也一直是可用的备用路径。

## 分批次实施

| 批次 | 内容 | 规模 |
| --- | --- | --- |
| 5 | 歌单仓储切回 IndexedDB（改 webpack alias，去掉 migrate）+ 「从服务器导入歌单」 | 小 |
| 6 | PWA 化：manifest、Service Worker、apple meta、图标、添加到主屏引导 | 中 |
| 7 | iOS 专项：MediaSession 锁屏控制、音频解锁、可视化策略 B 放宽到同源 | 中 |
| 8 | 移动端布局：底部 Tab 栏 + 抽屉侧栏 + 竖屏适配 | 中 |
| 9 | 部署：Dockerfile、render.yaml、fly.toml、代理白名单、部署文档 | 小 |
| 10 | iPhone 专项：安全区适配 + 详情页层级（见下节） | 小 |
| 11 | iPhone 专项：竖屏播放条被底部 Tab 栏盖住（见下节） | 小 |

## 批次 10：iPhone 上的两处界面问题

用户反馈（iPhone 主屏启动的 PWA）：

1. 「歌曲详情页和关闭歌曲详情页按钮还是被搜索按钮遮住了」
2. 「播放模式按钮不见了，比如随机，单曲播放，循环播放等等」

### 问题 2 的结论：已经修好，用户看到的是旧包

「播放模式按钮不见了」在 `0f5d99cb`（2026-11-29 20:51）就修了——
窄屏样式原先把 `.music-extra` 里除音量、播放列表之外的按钮全藏了，
连播放模式（循环 / 单曲 / 随机）一起没了。

用户的反馈时间是 20:00，**早于这个提交 51 分钟**，所以他看到的是修复前的版本。
线上 bundle 里已经能看到修好的规则：

```
.music-extra .extra-btn:not([data-role=volume]):not([data-role=playlist]):not([data-role=repeat]){display:none}
```

Service Worker 对静态资源是「缓存优先 + contenthash 文件名」，内容变了文件名就变，
所以重新打开 PWA 就会拿到新包。**用户需要把 App 从多任务里彻底划掉再从主屏点开**
（只切后台再切回来，iOS 会恢复旧页面快照）。

### 问题 1 的根因：没有适配 iOS 安全区

网页版的 PWA 配置是「全屏运行」：

```html
<meta name="viewport" content="..., viewport-fit=cover, ..." />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
```

- `viewport-fit=cover`：页面铺到刘海屏的圆角 / 状态栏区域
- `black-translucent`：状态栏**半透明浮在页面之上**，页面自己不再给状态栏留位置

于是页面最上面 47px（刘海机型）被系统的状态栏（时间 / 电量 / 刘海）压住。
而应用自己的顶部 UI 正好全在这个区域里：

| 元素 | 修复前的位置 | 落在哪 |
| --- | --- | --- |
| 顶栏搜索框 | `y ≈ 11 ~ 43` | 状态栏里 |
| 详情页关闭按钮 | `top: 16px`，36px 高 | 状态栏里 |

修复前全仓库只有 `src/web/components/MobileNav.scss` 的抽屉用了一次
`env(safe-area-inset-top)`，顶栏 / 详情页 / 面板都没管。

### 修法

1. **安全区下沉**（桌面端 `env()` 恒为 0，不受影响）：
   - 顶栏：`height: calc(var(--appHeaderHeight) + env(safe-area-inset-top))` +
     `padding-top: env(safe-area-inset-top)`
   - 详情页浮层：`padding-top: env(safe-area-inset-top)`
   - 侧滑面板：`top: calc(var(--appHeaderHeight) + env(safe-area-inset-top))`
   - 移动端菜单按钮：`top: env(safe-area-inset-top)`
2. **详情页的关闭按钮从 `fixed` 改成 `absolute`**：
   `fixed` 的包含块是视口，但这个按钮在 DOM 上属于详情页浮层，
   浮层自己带 transform（挂载动画 `slideInUp`）时包含块会变成浮层，
   位置与层级在不同浏览器上表现不一致。改成 `absolute` 之后，
   它的包含块稳定地是详情页浮层本身（`z-index: 3000`，高于顶栏的 2000）。
3. **详情页打开时把顶栏藏掉**（窄屏）：
   详情页是整屏浮层，顶栏（2000）本来就被它完全盖住（浮层背景不透明），
   留着只是让两层抢位置。`MusicDetail` 组件给 `body` 挂 `music-detail-open` 标记，
   窄屏样式据此 `display: none` 掉顶栏与菜单按钮——
   视觉上没差别，但层级问题从根上没了。

### 怎么验的（本机没有 iPhone）

用内置浏览器 + 同源 `iframe` 模拟 iPhone 视口：

- iframe 尺寸 375×667 → 媒体查询命中 `(max-width: 767px)`
- 注入一段覆盖样式，把 `env(safe-area-inset-top)` 换成 47px、`-bottom` 换成 34px
  （`env()` 不能被覆盖，只能在测试里等效替换）

实测结果（本地构建 + 本地服务端）：

| 量 | 值 |
| --- | --- |
| 顶栏 | `y = 0 ~ 101`（54px 内容 + 47px 安全区），搜索框 `y = 59 ~ 89` |
| 菜单按钮 | `y = 47 ~ 101`，与顶栏内容区对齐 |
| 播放条 | `y = 521 ~ 577` |
| 底部 Tab 栏 | `y = 577 ~ 667`（56px + 34px 安全区） |
| 播放模式按钮 | `x = 317 ~ 339`，**可见** |
| 详情页打开时顶栏 | `display: none` |
| 关闭按钮 | `position: absolute`、`z-index: 3100`、`y = 63 ~ 99`（状态栏之下） |
| 关闭按钮命中测试 | `elementFromPoint` 命中按钮内的 svg ✓ |

**仍然需要 iPhone 真机确认**：刘海机型的安全区数值、WebKit 与 Chromium 的
层叠实现差异，只能在真机上复核。

### 后台播放与锁屏控制：能做什么、不能做什么

先说结论：**iOS 15.4 起，「加到主屏的 PWA 切后台/锁屏后音频被掐断」这个系统级
bug 已经修了**（[StackOverflow 的记录](https://stackoverflow.com/questions/60003027/ios-pwa-background-audio-support/71413598)）。
应用侧要做的只有三件：

| 要求 | 状态 |
| --- | --- |
| 媒体元素必须在 DOM 里（游离元素会被当成可回收的后台资源） | ✅ `audio-controller.ts` 里挂到 `document.body` |
| 必须带 `playsinline`（否则 iOS 当视频接管，尝试全屏播放） | ✅ 同上 |
| `navigator.mediaSession` 挂上曲目信息与播放控制 | ✅ `media-session.ts` |

本轮补的两处：

1. **`navigator.audioSession.type = "playback"`（iOS 17+）**
   iOS 把 **Web Audio 的输出默认路由到铃铛通道**，硬件静音开关一拨就没声；
   `<audio>` 媒体元素走的是**媒体通道**，不受影响（WebKit bug 237322）。
   网页版的可视化走策略 B（`createMediaElementSource`），音源的音频要经过
   AudioContext 再出来——**手机上静音开关一拨，开着可视化就听不到歌**。
   在用户手势里同步把 `audioSession.type` 切成 `playback` 即可（`src/web/audio-unlock.ts`）。

2. **锁屏封面的 MIME 类型**
   `MediaMetadata` 的 artwork 带上 `type`，系统少做一次类型嗅探。

做不到的：

- **锁屏无限时长播放**：iOS 的系统级限制，不是应用能绕过的。
  万一被系统打断（来电、Siri、闹钟），控制中心里点一下暂停再点播放，
  可以强制重建音频上下文恢复播放——这是用户侧的兜底手段。
- **锁屏 / 控制中心的进度条拖动**：iOS Safari 不支持 `seekto` 动作
  （`media-session.ts` 里已经逐个 try/catch，不支持的动作直接跳过）。

**仍需真机验证**：iOS 版本、锁屏后是否真的继续播、锁屏封面是否显示。


## 批次 11：竖屏下播放条被底部 Tab 栏盖住

用户反馈：竖屏时整条播放条不见了，只在 Tab 栏上沿露出 1~2px 的进度条，
「打开歌曲详情页」按钮自然也点不到。

### 根因：`100vh` ≠ 可见视口

`.app-container` 用的是 `height: 100vh`，而 `100vh` 在移动端是**最大视口**
（整块屏幕，iPhone 上是 852）；底部 Tab 栏是 `position: fixed`，
贴的是**可见视口**的底（783）。两者差 69px，于是：

- 播放条在文档流里，跟着 app 容器落在 706~762；
- Tab 栏（`z-index: 4100`）盖在 739~783；
- 播放条（`z-index: 4000`）被整条盖住，只在 Tab 栏顶边露出几像素。

关键点是：**一个在流里、一个是 fixed，两者的参照系不同**，所以调 `z-index`
永远压不平。

### 修法：让两者用同一套参照系

1. `src/renderer/app.scss`：`.app-container` 改用 `height: 100dvh`（保留 `100vh` 兜底），
   让容器高度跟随可见视口。桌面端（Electron）没有动态工具栏，`dvh == vh`，没有副作用。
2. `src/web/styles.scss`（窄屏媒体查询）：**播放条也改成 `position: fixed`**，
   `bottom: calc(var(--appMobileTabBarHeight) + env(safe-area-inset-bottom))`。
   这样播放条与 Tab 栏都是 fixed、都贴可见视口，无论 Safari 工具栏怎么伸缩都不会错位。
3. 配套留白：`.app-container` 的 `padding-bottom` 改成
   「播放条 + Tab 栏 + 安全区」；侧滑面板与详情页的底部偏移同步换成移动端的播放条高度变量
   （新增 `--appMobileMusicBarHeight: 56px`，替掉原先硬编码的 `56px`）。

### 验证

用 393×783 的同源 iframe + 注入 `!important` 模拟安全区，实测：

- 播放条 637~693，Tab 栏 693~783，两者不重叠；
- `elementFromPoint` 命中播放条内部（不是 Tab 栏）；
- 有歌时「打开歌曲详情页」按钮 644~688，位于播放条内，可点；
- 详情页打开后顶栏隐藏、关闭按钮可点。


## 部署方案

### 平台

- **Render**：免费层自带 HTTPS + 1GB disk。`render.yaml` 直接声明构建与启动命令。
- **Fly.io**：`fly.toml` 声明。免费层没有持久 disk，但我们本来就不需要。

两者都是「拉代码 → 构建 → 跑 `npm run start:web`」的流程。

### 必需的环境变量

| 变量 | 值 | 说明 |
| --- | --- | --- |
| `PORT` | 平台注入 | 监听端口 |
| `HOST` | `0.0.0.0` | 必须监听所有网卡 |
| `MUSICFREE_WEB_ROOT` | `web-dist` | 前端产物目录 |
| `MUSICFREE_RES_PATH` | `res` | 语言包 |
| `MUSICFREE_DATA_DIR` | 平台注入或 `/data` | 插件目录（插件要能持久化） |
| `MUSICFREE_PROXY_ALLOWLIST` | **必填** | 音源代理的域名白名单 |

`MUSICFREE_PROXY_ALLOWLIST` 不设置 = 对公网开放转发口 = SSRF。
仓库已内置该机制（不在白名单的 host 返回 403），但**公网部署必须配**。

### 插件来源

服务端启动时从 `MUSICFREE_DATA_DIR/musicfree-plugins` 读插件。
PaaS 上这个目录要么挂盘，要么在启动时从订阅源拉。
仓库里已有「插件订阅」能力（`PluginSubscription`），可以把内置主题/插件的订阅地址写进配置。

## 验证

iPhone 实机验证（这是本设计的验收标准）：

1. Safari 打开网址 → 出现「添加到主屏」引导
2. 添加到主屏 → 主屏出现图标 → 点开是全屏 App（无 Safari 地址栏）
3. 歌单能导入（从服务器拉），点歌能播
4. 锁屏 / 控制中心能看到曲目信息并控制播放
5. 切到别的 App 后音乐继续播
6. 桌面歌词/可视化等桌面专属功能在 iOS 上按预期降级
7. **每次改前端之后**：把 App 从 iOS 多任务里彻底划掉，再从主屏点开。
   只切后台再切回来，iOS 会恢复旧页面快照，看起来像「改了没生效」。
8. 顶栏搜索框、详情页关闭按钮都不在状态栏（时间 / 电量）底下；
   打开歌曲详情页时顶栏消失，关闭按钮可点
9. 竖屏时整条播放条可见（不被底部 Tab 栏盖住），播放模式按钮与
   「打开歌曲详情页」按钮都能点到
