# Web 端歌单无法播放：两个独立故障的定位与修复

## 背景

Web 版（`http://127.0.0.1:8788/`）跑起来之后，用户反馈**歌单里的歌播不出来**。

阶段 2 刚把歌单数据搬到服务端（`docs/superpowers/specs/2026-11-28-web-stage2-server-library-design.md`），
歌单面板 `src/web/components/SheetPanel.tsx` 只负责**展示**，不负责播放；
播放链路完全依赖「搜索结果列表」那一条路 —— 于是歌单里的歌没有任何入口能播。

排查后发现这是**两个互相独立**的故障叠在一起：

| # | 故障 | 影响面 | 性质 |
| --- | --- | --- | --- |
| 1 | 歌单视图没有播放入口 | **100%** 的歌单歌曲 | UI 缺失 |
| 2 | 服务端没有 Electron 宿主语义，插件兜底换源装不上 | 库中 **862 / 2327 首（37%）** | 链路断链 |

---

## 故障 1：歌单视图没有播放入口

### 现象

歌单详情面板里，每首歌只有标题、艺人、时长和一个「×」（移出歌单）按钮，
**没有任何能发起播放的控件**。桌面版的歌单视图有完整的播放按钮，
Web 版把它砍掉了。

### 修复

`src/web/components/SheetPanel.tsx` 新增 `onPlay(musicList, musicItem?)`：

- 每首歌行加一个 `▶` 按钮，点它 → 播放这一首
- 双击歌名行 → 同样播放这一首
- 歌单详情标题行加「播放全部」按钮 → 整个歌单作为播放队列

`src/web/app.tsx` 侧接 `trackPlayer.playMusicWithReplaceQueue(musicList, musicItem)`，
这样上一首/下一首就在**歌单内**循环，而不是跳回搜索结果。

标题行用 `position: sticky` 固定住 —— 歌单动辄几百首，不固定就够不着「播放全部」。

### 顺带的排版调整

歌单面板只有 280px 宽，加上 `▶` 按钮后歌名只剩 60px，
「Hungarian Rhapsody No. 2」被截成「Hun…」。所以：

- 面板加宽到 320px
- 艺人列从固定 72px 改成 `flex: 0 1 60px`（空间不够时先让位给歌名）
- 行内间距 8px → 6px

---

## 故障 2：服务端的插件兜底换源装不上

### 现象

即使有了播放入口，**kuwo 平台的歌还是取不到音源**（库里 kuwo 有 862 首，占 2327 首的 37%）。

服务端只有 10 个插件，**没有 kuwo 原生插件**。按理说这批歌应该由
「把你的歌单带走」插件接管 —— 它是个多平台路由插件，
会在宿主取源失败时用 `_originPlatform` / `_src` 里的信息**跨平台严格匹配**兜底换源。

实测所有 kuwo 歌曲取源都是 `no-url`（1–4ms 失败），说明**兜底机制根本没生效**。

### 根因链

「把你的歌单带走」插件在加载时会：

1. 判断 `process.versions.electron` 存在 → 认定「自己跑在 Electron 宿主里」
2. 通过 `Module._load('electron')` 拿到宿主模块
3. 劫持 `ipcMain._invokeHandlers` 里的 `@shared/plugin-manager/call-plugin-method`，
   在取源失败时接管

服务端是纯 Node，这条链有**四处断点**：

| # | 断点 | 修复 |
| --- | --- | --- |
| 1 | `src/server/index.ts` 的 `/api/plugin/call` 直接调 `PluginManager.callPluginMethod`，**绕过 handler 表** | 改成 `ipcRenderer.invoke("@shared/plugin-manager/call-plugin-method", {...})`，和桌面版渲染进程一致 |
| 2 | `src/server/stubs/electron.ts` 的 `ipcMain` 是空壳，**没有 `_invokeHandlers`** | 按 Electron 真实语义实现：`_invokeHandlers` Map + `handle` / `handleOnce` / `removeHandler` / `removeAllListeners`；`ipcRenderer.invoke` 走 handler 表并传 `{sender:null}` 事件对象 |
| 3 | 插件用 `Module._load('electron')` 取宿主模块，服务端里 `require('electron')` 根本不存在 | 在 stub 里拦截 `Module._load('electron')` 指向本替身（带 `__musicfreeElectronStubInstalled` 幂等标记） |
| 4 | `process.versions.electron` 不存在 → 插件直接判定「不是桌面宿主」，**桥压根不装** | 补写 `process.versions.electron = "25.3.0"`（类型只读，运行时用 `(process.versions as any)` 写） |

附带：`BrowserWindow` 补 `static getAllWindows()` / `static getFocusedWindow()`，
插件会调它们，否则会 unhandled rejection。

### 为什么选「补齐宿主语义」而不是「宿主自己扫插件」

试过在 `src/shared/plugin-manager/main/index.ts` 的 `callPluginMethod` 里加
「没有匹配插件时依次扫所有插件」的兜底，**失败**：

- 浅拷贝歌曲条目会破坏插件给 `platform` 装的**保护访问器**
  （插件写 platform 再读回来判断路由），插件的路由直接失效
- 深拷贝能保住访问器，但慢到 67s
- 而且缓存命中失败后不会再继续扫

插件自带严格匹配 + 多级缓存 + 兜底提示，比宿主暴力扫描更正确；
桌面版本来就依赖这条链。**该改动已完全还原**（`git checkout --`）。

### 代价

插件的跨平台严格匹配搜索要 **8–20 秒**才命中（桌面版同样）。
这是插件的固有成本，不是 bug。

---

## 验证

浏览器实测（`http://127.0.0.1:8788/`）：

| 场景 | 结果 |
| --- | --- |
| 歌单第一首点 `▶` | `Because You Loved Me` 正常播放（队列 833） |
| 842 首大歌单点「播放全部」 | 队列长度 842，`Because You Loved Me`（Céline Dion）正常播放 |
| kuwo 歌曲 `Hungarian Rhapsody No. 2`（`kuwo@9902300`） | 播放中（00:21 / 10:23），音源落在网易云 CDN —— **兜底换源生效** |
| 控制台 | 无报错 |

其它检查：`npx tsc --noEmit` 通过、`eslint --quiet` 0 error、`npm test` 78 passed。

---

## 附：踩过的坑

- **插件给歌曲条目的 `platform` 装的是保护访问器**（写被忽略、读恒为自然平台），
  所以**不能浅拷贝条目**，否则插件的路由判断失效。
- `PluginManager.setup()` 的顺序是「先注册 ipcMain handler（第 1 步）→ 再加载插件（第 3 步）」，
  所以插件加载时 handler 已经存在，桥能装上。
- 歌单侧栏的选中态和详情标题来自**同一个 `sheetId`**，所以两者永远不会不一致。
