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
