# 网页版部署指南（公网 / iPhone PWA）

把 MusicFree 网页版部署到公网，在 iPhone 上用 Safari「添加到主屏幕」当本地 App 一样听歌。

设计文档见 `docs/superpowers/specs/2026-11-30-web-ios-pwa-design.md`，
实施记录见 `docs/superpowers/plans/2026-11-30-web-ios-pwa.md`。

## 架构

```
┌─ iPhone Safari（添加到主屏的 PWA）──────────────────────────┐
│  前端 web-dist：UI / 路由 / 弹窗（复用桌面版组件树）          │
│  歌单 + 封面 + 歌词 + 时长  → IndexedDB（Dexie）              │
│  Service Worker：静态资源缓存，断网也能开壳                    │
│  MediaSession：锁屏 / 控制中心里的播放控制                     │
└──────────────────────┬───────────────────────────────────────┘
                       │ 同源 /api/*
┌─ Node 服务端（Docker 镜像）──────────────────────────────────┐
│  插件运行时（new Function + 假 require）                      │
│  音源代理 /api/proxy（伪造 Referer / UA，绕开防盗链）          │
│  主题包静态资源                                               │
│  /data：歌单库 library.json、插件、配置（挂卷才跨重启保留）      │
└──────────────────────────────────────────────────────────────┘
```

**服务端可以做成无状态的**：歌单最终存在浏览器本地，服务端只负责插件运行时、
音源代理、主题包。所以部署到免费 PaaS 不需要数据库。

> 但**换设备时**（比如从电脑换到 iPhone）新设备的 IndexedDB 是空的，
> 需要从服务端拉一次 —— 这时服务端那份歌单库就有用了。详见「歌单怎么过去」。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口。Render / Fly 会自己注入 |
| `HOST` | `0.0.0.0` | **必须**监听所有网卡，否则容器外面访问不到 |
| `MUSICFREE_WEB_ROOT` | `<repo>/web-dist` | 前端产物目录 |
| `MUSICFREE_RES_PATH` | `<repo>/res` | 语言包目录 |
| `MUSICFREE_DATA_DIR` | `~/.musicfree-web` | 数据目录（歌单库 / 插件 / 配置） |
| `MUSICFREE_BUILTIN_PLUGINS` | 无 | **自带插件目录**：里面的 `*.js` 会在首次启动时拷进数据目录 |
| `MUSICFREE_PROXY_ALLOWLIST` | 无（放行全部） | **音源代理白名单，公网部署必填** |
| `MUSICFREE_APP_VERSION` | `0.0.8` | 对外暴露的版本号 |
| `MUSICFREE_DESKTOP_USERDATA` | 无 | 桌面版 userData 路径（本地开发时用来搬插件） |

### 代理白名单

`/api/proxy` 是一个对外开放的转发口（用来伪造 Referer / UA 绕开各平台的防盗链）。
**不配白名单就等于替别人做代理 = SSRF**。服务端启动时也会打一条醒目日志提醒。

匹配方式（`src/server/proxy.ts`）：逗号分隔的域名后缀，
`host === 后缀 || host.endsWith("." + 后缀)`。

各平台音源地址所在的域名：

| 平台 | 域名 |
| --- | --- |
| 网易云 | `music.126.net` |
| QQ 音乐 | `music.qq.com`、`qqmusic.qq.com`、`y.gtimg.cn`、`gtimg.cn` |
| 酷狗 | `kugou.com` |
| 酷我 | `kuwo.cn` |
| B 站 | `bilibili.com`、`bilivideo.com`、`hdslb.com` |

一份可直接用的值：

```
music.126.net,music.qq.com,qqmusic.qq.com,gtimg.cn,kugou.com,kuwo.cn,bilibili.com,bilivideo.com,hdslb.com
```

> 插件自己调 API（搜索、取歌词）走的是服务端的 `fetch`，**不经过代理**，
> 所以不受这个白名单限制。白名单只管**音频/视频流**。

## 插件怎么带过去

仓库里的 `plugins/` 目录被 `.gitignore` 忽略了（插件是社区里的第三方代码，不入库）。
所以部署时分两种情况：

**情况 A：镜像里带插件**（推荐，一次搞定）

把插件的 `*.js` 放进 `plugins/` 目录再构建镜像：

```bash
# 从桌面版或本地服务端的数据目录拷插件出来
cp "$USERPROFILE/.musicfree-web/musicfree-plugins/"*.js plugins/
# 或者从桌面版
cp "$APPDATA/MusicFree/musicfree-plugins/"*.js plugins/

docker build -t musicfree-web .
```

服务端首次启动时会把 `MUSICFREE_BUILTIN_PLUGINS` 目录里的 `*.js`
拷进数据目录（数据目录里已经有插件就不动）。

**情况 B：部署完再装**

网页版的「插件管理」页面在浏览器里能用（`/api/plugin/install-remote`），
部署完打开网址，进插件管理页装一次就行。插件装在服务端，所有设备共用。

### 已经不用手动做了：插件入库

上面两种做法现在都省了 —— 插件副本已经放在仓库的 **`deploy/plugins/`** 里，
Dockerfile 会 `COPY deploy/plugins ./plugins`，服务端启动时自动拷进数据目录。

仓库里这 10 个（第三方社区插件）：

```
bilibili-music.js  bilibili-mv.js  free-music.js  full-track.js  hot-sheets.js
JlrC9ftRUeRZrd3TfiRkq.js  kugou-music.js  lyric-source.js  music-chart.js  qq-music.js
```

> `JlrC9ftRUeRZrd3TfiRkq.js` 的文件名是安装时生成的哈希（原始文件名丢了），
> 插件本身是「把你的歌单带走」。

要更新插件：把新的 `*.js` 覆盖进 `deploy/plugins/` 再提交即可。
`.gitignore` 里 `plugins` 那条不带斜杠，git 会在任意层级匹配目录名，
所以有 `!deploy/plugins/**` 把它重新包含进来 —— 别删那条。

## 歌单怎么过去

网页版的歌单最终存在**浏览器的 IndexedDB** 里。服务端那份 `library.json`
只是「换设备时的种子」。

**从桌面版推给服务端**（桌面版 → 部署好的服务器）：

1. 桌面版「设置 → 常规 → 网页版服务端地址」填上公网地址
   （也可以直接改 `config.json` 里的 `webServer.url`），点「推送到服务端」即可。
2. 桌面版启动时也会自动推一次（`mode=merge`：服务端已有的歌单保留）。
   设置页的按钮用的是 `mode=overwrite`（以本地为准，全量替换）。

**从服务端拉进浏览器**（iPhone 首次打开时自动做）：

网页版启动时会 `GET /api/library/export` 拉一次，
写进浏览器的 IndexedDB（同名歌单合并，不新建）。
之后侧边栏「我的歌单」里还有「从服务器导入歌单」可以手动再拉一次。

**服务端被清空了怎么办（自动恢复）**：

Render 免费层**没有持久磁盘**，重新部署后 `/data` 会被清空，
服务端那份歌单库就没了 —— 但**真正的数据在桌面版和浏览器的 IndexedDB 里，
两边都不会因为部署而丢**。服务端那份只是「换设备时的种子」，
空了就自动补回来：

| 谁在线 | 谁来补 | 用什么模式 |
| --- | --- | --- |
| 桌面版开着 | 桌面版（它每 2 秒轮询一次服务端，发现库空了就把本地歌单推上去） | `overwrite`（以桌面版为准，它是主副本） |
| 只有手机在用 | 网页版（打开页面时发现服务端是空的，就把浏览器里的歌单推回去） | `merge` |

两条路不会互相挡：`merge` 只补服务端没有的歌单，
而桌面版后续的 `overwrite` 会以它那份为准。

> 想让服务端**自己**就存得住，得挂持久盘：
> Render 的付费实例（Starter $7/月 + 持久盘 $0.25/GB/月）在 `render.yaml` 里
> 取消 `disk:` 那几行的注释即可，**代码一行都不用改**；
> 或者用 Fly.io 挂卷（卷按量计费）。

## 部署：Render（免费）

Render 后台 → **Blueprints** → New Blueprint Instance → 选本仓库：

1. 填 `MUSICFREE_PROXY_ALLOWLIST`（**必填**），用这一份：

   ```
   music.126.net,music.qq.com,qqmusic.qq.com,gtimg.cn,kugou.com,kuwo.cn,bilibili.com,bilivideo.com,hdslb.com
   ```

2. 其余的 `render.yaml` 里都声明好了（Dockerfile 构建、`/api/health` 健康检查、
   所有路径环境变量、`region: singapore`），Apply 就行。

也可以直接开这个链接进到预填好的蓝图页：

```
https://dashboard.render.com/blueprint/new?repo=https%3A%2F%2Fgithub.com%2Facientemple%2FElegantMusicFreeDesktop
```

### 免费层真实限制（2026 年 11 月核实）

| 限制 | 数值 | 对这个项目的影响 |
| --- | --- | --- |
| 实例规格 | 512 MB / 0.1 CPU | 装得下 10 个插件，但冷启动会偏慢（首次唤醒可能 1 分钟以上） |
| 休眠 | 15 分钟无入站流量就休眠 | 手机上点开要等冷启动，别指望秒开 |
| 文件系统 | **临时**，重启/重新部署即清空 | 服务端那份歌单库会空（**会自动补回来**，见上面「服务端被清空了怎么办」）；浏览器里的 IndexedDB 不受影响 |
| 出站带宽 | **每月 5 GB** | **所有音频都走服务端代理**，一首歌 3~5 MB → 约 1000 首/月，自己听够用，别整天挂后台播放 |
| 数据库 | 免费 Postgres 30 天过期 | 本项目不用数据库，无影响 |

需要持久磁盘 / 常驻 / 更大流量时，Render 的 Starter 实例是 $7/月。

### 拿到公网地址之后

1. 桌面版「设置 → 常规 → 网页版服务端地址」填上
   `https://<服务名>.onrender.com`，点「推送到服务端」。
   （桌面版启动时也会自动推一次，但**要等插件加载完**，冷启动可能要一两分钟。）
2. iPhone 用 **Safari** 打开这个地址 → 底部「分享」→「添加到主屏幕」。
3. 第一次打开时网页版会自动从服务端把歌单拉下来（拉不到就手动点侧边栏的
   「从服务器导入歌单」）。

> ✅ **重新部署不用手动推歌单了** —— Render 免费层的 `/data` 是临时文件系统，
> 重启即清空，但服务端会在**几秒内自动恢复**：
> 桌面版开着就由桌面版补推（overwrite），只有手机在用就由网页版补推（merge）。
> 桌面版和手机都离线时服务端那份是空的，等任意一端上线即补回。

### 免费层的两个限制

- **15 分钟没人访问就休眠**，下次访问要等冷启动（几十秒）。
- **没有持久磁盘**：服务重启后 `/data` 会被清空，服务端那份歌单库会空，
  但**会自动补回来**（桌面版或网页版补推），网页版浏览器里的数据更是不受影响。

## 上线前自检

本机没有 Docker 也能验部署形态：

```bash
npm run build:web
npm run build:web-server
npm run verify:web-deploy
```

它按 Dockerfile 的目录结构在临时目录搭一份、用 Dockerfile 里那套环境变量
把服务端跑起来，逐个接口验一遍（health / 首页 / manifest / sw.js / 图标 /
语言包 / 主题 / 插件 / 内置插件播种 / 内置主题播种）。

### 三层验证，各管一段

| 验证 | 命令 | 验的是什么 |
| --- | --- | --- |
| 构建阶段（本机等价） | `npm run verify:web-deploy:build` | `npm ci --ignore-scripts` + 两个构建脚本能不能跑通，产物齐不齐 |
| 运行阶段（生产依赖） | `npm run verify:web-deploy:prod` | 只装生产依赖时服务端能不能起、外部依赖齐不齐、会不会碰原生模块 |
| 镜像本体（真 Docker） | 推 master 触发 `.github/workflows/docker-verify.yml` | 真 `docker build` + 真容器启动 + 10 项接口断言 |
| 部署后（公网体检） | `npm run verify:web-deploy:public -- https://<域名>` | 线上是不是跑的那份构建、插件主题有没有播种、代理白名单在公网下是否生效、歌单能不能导出 |

第三层跑在 GitHub Actions（ubuntu runner，自带 Docker，环境和 Render 一致），
本机不用装 Docker Desktop：

```bash
gh workflow run docker-verify.yml --repo acientemple/ElegantMusicFreeDesktop
gh run watch   --repo acientemple/ElegantMusicFreeDesktop
```

> 真正上线还是建议在有 Docker 的机器上 `docker build` 跑一遍 ——
> 前两层验的是**逻辑**，第三层才验镜像本身。

### 用**生产依赖**再验一遍（推荐）

```bash
npm run verify:web-deploy -- --prod-deps
```

镜像的运行阶段只装生产依赖（`npm ci --omit=dev`），而仓库里的 `node_modules`
是全的（含 devDependencies）。不切到生产依赖验，就可能把
「某个包其实是 devDependency」这类问题留到线上才炸。

`--prod-deps` 会按 `package-lock.json` 把非 dev 的包搬进模拟目录
（等价于 `npm ci --omit=dev`，但不需要联网），然后多验两条：

- **运行期外部依赖可解析**：服务端 bundle 里每个外部 require 都得在生产安装里找得到；
- **不依赖需编译的原生模块**：镜像里 `--ignore-scripts` 不编译
  better-sqlite3 / sharp，服务端一旦 require 它们就会在启动时炸。

> 真正上线还是建议在有 Docker 的机器上 `docker build` 跑一遍 ——
> 这个脚本验的是**目录布局与环境变量**，验不了镜像本身。

## 部署：Fly.io

```bash
fly launch --no-deploy          # 用仓库里的 fly.toml
fly volumes create musicfree_data
fly secrets set MUSICFREE_PROXY_ALLOWLIST="music.126.net,music.qq.com,..."
fly deploy
```

拿到 `https://<app>.fly.dev` 之后的步骤跟 Render 一样。

挂卷之后 `/data` 跨重启保留，歌单库不用重新推。

## 本地跑 Docker

```bash
docker build -t musicfree-web .
docker run -d -p 8787:8787 \
  -e MUSICFREE_PROXY_ALLOWLIST="music.126.net,music.qq.com,..." \
  -v musicfree-data:/data \
  --name musicfree-web \
  musicfree-web
```

打开 http://127.0.0.1:8787 。

### 镜像里的目录长什么样

```
/app
├── out/web-server/index.js   ← 服务端 bundle
├── web-dist/                 ← 前端产物
├── res/                      ← 语言包
├── themepacks/               ← 内置主题包（服务端按 __dirname/../../themepacks 找）
├── plugins/                  ← 内置插件目录（把 *.js 放这儿）
├── node_modules/             ← 运行期依赖，不能省（见下）
└── /data                     ← 数据目录（歌单库 / 插件 / 配置），挂卷才跨重启保留
```

> **`node_modules` 不能省**：服务端 bundle 把第三方包一律留在外部引用
> （插件运行时要用一张假的 require 表在运行时 require 它们，打包进去反而会坏），
> 所以 `npm ci --omit=dev` 的产物必须在 `/app/node_modules`，
> bundle 在 `/app/out/web-server/`，Node 往上找一层正好找到。

## 不用 Docker 也能跑

```bash
node scripts/build-web.js
node scripts/build-web-server.js
MUSICFREE_PROXY_ALLOWLIST="music.126.net,music.qq.com,..." node out/web-server/index.js
```

## iPhone 上装成 App

1. Safari 打开网址（**必须是 Safari**，Chrome 不支持「添加到主屏幕」成 PWA）
2. 底部「分享」→「添加到主屏幕」
3. 主屏出现图标 → 点开是**全屏无地址栏**的 App
4. 锁屏 / 控制中心能看到曲目信息并控制播放

> 一定要「添加到主屏幕」：只有 PWA 形态才是全屏，
> 而且 Safari 标签页 7 天不访问会清掉 ITP 存储（IndexedDB 可能一起没），
> PWA 有存储豁免。

## 网页版与桌面版的行为差异

网页版复用桌面版的组件树，但浏览器环境和 Electron 差在几个地方，
下面这几条是踩过坑之后专门处理过的：

### 长列表的撑高方式（Safari 大歌单显示错乱）

虚拟列表以前用**一个空的 `<tfoot>`** 来撑出滚动区域的高度。
Blink 会把表格的额外高度算到 tfoot 上，**WebKit 不会** ——
多出来的几千像素会被分摊到当前可见的那几十行上，
行与行之间被撑开，歌单一长就整片错位。
表现是「小歌单（几十首）正常，大歌单（几百首）界面显示有问题」。

现在改成用一个普通的块级元素（`.music-list--virtual-spacer`）占位，
表格本身不再设高度，各浏览器行为一致。

### 滚动容器找不到时不再截断

`useVirtualList` 之前在找不到滚动容器时只渲染 50 条，
于是在某些环境下 800 首歌的列表只剩前 50 首能看到、后面一片空白。
现在找不到滚动容器就**整列表都渲染出来**，并同时监听 window 的滚动兜底。

### 右键菜单

网页版本来就能弹应用自己的右键菜单，但有两个缺口：

- 浏览器自带的菜单会一起冒出来 → 网页版在 `contextmenu` 里 `preventDefault()`；
- 触屏没有右键键，iOS 长按弹的是系统菜单 → 用 `useLongPress`
  （按住 0.5 秒不动）自己实现一套，歌曲列表 / 播放队列 / 侧边栏歌单
  **以及歌曲详情页的歌词区**都支持。

歌词区长按弹出的就是桌面版那套菜单：设置字号、显示/隐藏翻译、
下载歌词（.lrc / .txt）、**搜索歌词**、智能匹配歌词、声音识别歌词、取消关联歌词。

> ⚠️ 长按之后浏览器会**补一个 click**（落在刚弹出的菜单上），
> 不吃掉它菜单会「闪一下就没了」。`useLongPress` 在捕获阶段把它吞掉了，
> 细节见 `src/hooks/useLongPress.ts` 里的注释 ——
> 那两条都是用 CDP 真实触摸事件实测出来的，不是猜的。

### 插件调用的超时额度

桌面版是本地直连插件，每个插件 8 秒。
网页版要绕一圈自己的服务端（浏览器 → 服务端 → 音乐平台），
而 Render 免费层 15 分钟不访问就休眠，冷启动要几十秒 ——
8 秒的额度会让**所有**插件都判超时，「搜索歌曲」永远搜不到。
所以网页版放宽到 30 秒（`getPluginSearchTimeout()`），
弹窗里还会显示「正在搜索：XX、YY」，搜不到时给一个「重试」。

## 已知限制

- **iOS 上没有 `captureStream()`** → 页内可视化走的是分析器策略 B
  （`createMediaElementSource`，只对同源音源安全）。网页版的音源是同源代理，
  正好满足条件。
- **锁屏无限时长播放做不到** —— 那是 iOS 的系统级限制。
- **PWA 图标只有 192×192**（`sharp` 的原生二进制装不上，没法生成 512×512 maskable）。
  iPhone 主屏图标是 180×180，够用。
- **系统级快捷键没有**（浏览器里不存在 `globalShortcut`），手机上无所谓。
- **本地音乐 / 下载管理在网页版里没有**（浏览器碰不到磁盘）。

## 排查

| 现象 | 多半是 |
| --- | --- |
| 打开是白屏 | 服务端没起 / `MUSICFREE_WEB_ROOT` 指错了 / 没跑 `node scripts/build-web.js` |
| 搜索不到歌 | 插件没装上 —— 看服务端日志「插件加载完成：N 个」，N 是 0 就是没插件 |
| 播放 403 | 音源域名不在 `MUSICFREE_PROXY_ALLOWLIST` 里 |
| 播放没声音 | iOS 上要看是不是被自动播放策略拦了 —— 点一下播放按钮再试 |
| **代理一律返回 500** | 转发时 Host/SNI 用错。Host 必须是**目标域名**：用本站域名会让 Node 拿它比对上游证书 altnames，直接 `ERR_TLS_CERT_ALTNAME_INVALID`。见 `src/server/proxy.ts` 的 `buildForwardOptions` |
| **需要 Referer 的音源放不出** | 插件给的 `referer` 被当成浏览器的 referer 一起过滤掉了。浏览器的头和插件的头要分层处理：浏览器那层过滤，插件那层原样保留 |
| 歌单莫名消失 | Render 免费层 `/data` 是临时的，重新部署后会被清空 —— **会自动补回来**（桌面版或网页版补推）；若桌面版与手机都离线，等任意一端上线即可 |
| **Safari 上大歌单行距错乱 / 只剩前几十首** | 虚拟列表撑高方式与 WebKit 不兼容（空 `<tfoot>` 不会被算进表格高度）。已改成块级占位元素；若仍复现，确认线上包是最新的（看 `web-dist/index.html` 里的 `index.<hash>.js`） |
| **「搜索歌曲」一直转圈最后说没搜到** | 网页版的插件调用要绕服务端，冷启动时超过 8 秒额度就会被判超时。已放宽到 30 秒并显示检索进度；若仍超时，多半是服务端刚被唤醒，再点一次「重试」 |
| 手机上右键菜单弹不出来 | 触屏要用**长按**（0.5 秒），不是右键；同时 iOS 的系统长按菜单已被 `-webkit-touch-callout: none` 关掉。歌词区也要长按（桌面版的右键菜单在手机上等价于长按） |
| iPhone 上没有「添加到主屏幕」 | 用的是 Chrome 不是 Safari |
| 界面文案显示成 `web.mobile_tab.search` | Service Worker 缓存了旧语言包 —— 见 `src/web/public/sw.js` |
