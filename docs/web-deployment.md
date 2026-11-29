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

> ⚠️ Render 免费层**没有持久磁盘**，服务重启后 `/data` 会被清空，
> 服务端那份歌单库就没了。网页版自己浏览器里的数据不受影响，
> 但换新设备前要记得在桌面版里重新推一次。
> 要持久化就用 Fly.io 挂卷（卷按量计费），或者自己搭一台有盘的机器。

## 部署：Render（免费）

Render 后台 → **Blueprints** → New Blueprint Instance → 选本仓库：

1. 填 `MUSICFREE_PROXY_ALLOWLIST`（**必填**），用这一份：

   ```
   music.126.net,music.qq.com,qqmusic.qq.com,gtimg.cn,kugou.com,kuwo.cn,bilibili.com,bilivideo.com,hdslb.com
   ```

2. 其余的 `render.yaml` 里都声明好了（Dockerfile 构建、`/api/health` 健康检查、
   所有路径环境变量），Apply 就行。

### 拿到公网地址之后

1. 桌面版「设置 → 常规 → 网页版服务端地址」填上
   `https://<服务名>.onrender.com`，点「推送到服务端」。
2. iPhone 用 **Safari** 打开这个地址 → 底部「分享」→「添加到主屏幕」。
3. 第一次打开时网页版会自动从服务端把歌单拉下来（拉不到就手动点侧边栏的
   「从服务器导入歌单」）。

### 免费层的两个限制

- **15 分钟没人访问就休眠**，下次访问要等冷启动（几十秒）。
- **没有持久磁盘**：服务重启后 `/data` 会被清空，服务端那份歌单库就没了。
  网页版自己浏览器里的数据不受影响，但**换新设备前要重新推一次**。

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
| iPhone 上没有「添加到主屏幕」 | 用的是 Chrome 不是 Safari |
| 界面文案显示成 `web.mobile_tab.search` | Service Worker 缓存了旧语言包 —— 见 `src/web/public/sw.js` |
