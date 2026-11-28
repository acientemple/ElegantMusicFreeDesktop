# Web 化阶段 3：网页版与桌面版功能对齐

## 背景

阶段 1 把 MusicFree 跑成了 Web 站点（服务端跑插件 + 浏览器当前端），
阶段 2 把歌单数据搬到服务端。

但阶段 1 的网页端是**另写的一套精简 UI**（`src/web/` 只有 4 个组件），
跟桌面端（`src/renderer/`，50+ 组件、13 个页面路由）比，缺了绝大部分功能：

- 没有侧边栏导航（榜单 / 推荐歌单 / 插件管理 / 最近播放）
- 没有播放队列面板、没有歌词详情浮层
- 播放条只有播放/暂停/进度/音量，没有音质、倍速、循环模式、收藏
- 22 条快捷键一条都没有（缺 page 内的 message-bus）
- 没有弹窗体系（编辑信息 / 搜完整版 / 搜 MV / 搜歌词 / 智能歌词 / 听歌识曲 / 卡拉OK）
- 没有设置页、没有插件管理页、没有主题页

本阶段的目标：**让网页版具备桌面版的全部功能**，
并且保持两端行为一致（同一套组件、同一套命令表、同一套业务逻辑）。

---

## 核心决策：不重写，而是**复用桌面端的组件树**

### 为什么

桌面端的大部分 UI 其实是**纯 React**：

- `src/renderer/pages/main-page/` 下的 13 个页面路由，全是 React + 插件调用
- `src/renderer/components/Modal/` 19 个弹窗模板、`Panel/` 3 个侧滑面板
- `src/renderer/components/MusicBar/` 播放条（音质 / 倍速 / 音量 / 循环模式 / 队列）
- `src/renderer/components/MusicDetail/` 歌词详情浮层
- `src/renderer/core/**` 的业务逻辑（播放器控制器、歌词、MV、卡拉OK…）

真正依赖桌面的只有三类：

| 类别 | 例子 | Web 端的等价物 |
| --- | --- | --- |
| **系统窗口** | 桌面歌词、迷你模式、独立可视化窗口、窗口置顶 | 没有等价物 → 隐藏（可视化改用页内浮层，见批次 4） |
| **本地磁盘** | 本地音乐库、下载到磁盘、在文件夹中显示 | 没有等价物 → 隐藏（歌单导入导出改用浏览器下载/选择） |
| **系统级快捷键** | `globalShortcut` | 浏览器没有 → 只保留页内快捷键 |

所以正确做法不是「把功能一个个重写成 Web 版」，
而是**让网页端跑桌面端那套组件树**，把上面三类在 Web 端屏蔽掉。

### 怎么做

```
网页端                                桌面端
─────────────────────────────────────────────────────────
src/web/index.tsx  ──┐
src/web/app.tsx    ──┤  结构完全对齐
src/web/bootstrap.ts─┘
        │
        ├─ HashRouter + 同一张路由表（src/renderer/pages/main-page）
        ├─ AppHeader / MusicBar / MusicDetail / Panel / Modal / ContextMenu
        ├─ src/renderer/document/commands.ts ← 命令表（两端共用）
        └─ src/renderer/core/**           ← 业务逻辑（两端共用）
```

「是否 Web 端」用 `getGlobalContext().platform === "web"` 判断
（新增 `src/renderer/utils/is-web.ts`），凡是桌面专属的 UI 就地隐藏。

---

## 这一批做了什么

### 1. 桥（`src/web/bridge.ts`）补齐 preload 能力

桌面端渲染进程的能力全是 preload 用 `contextBridge` 挂到 `window` 上的，
Web 版没有 preload，这层改成「直接请求服务端 / 用浏览器 API」。

新增：

| 能力 | Web 端实现 |
| --- | --- |
| `@shared/message-bus/main` | 页内命令总线（`src/web/message-bus.ts`），22 条命令在页内派发 |
| `@shared/short-cut` | 全局快捷键注册 = 空实现（浏览器没有系统级快捷键） |
| `@shared/themepack` | 主题包：CSS 由服务端托管，前端注入 `<style id="themepack-node">` |
| `@shared/window-drag` / `window-resize` | 空实现（浏览器不需要拖窗口/缩窗口） |
| `dialog.showOpenDialog` | `<input type="file">`，选中的 File 按文件名缓存 |
| `dialog.showSaveDialog` | 只问出文件名，真正的下载在随后的 `fs.writeFile` |
| `fs.writeFile` | 触发浏览器下载（Blob + `<a download>`） |
| `fs.readFile` | 读回 `showOpenDialog` 选中的那个文件 |

「保存/打开」的**调用顺序保持不变**，所以歌单导入导出、歌词导出等上层代码一行都不用改。

### 2. 命令表抽成共用模块

`src/renderer/document/bootstrap.ts` 里那 200 多行命令注册（22 条 `ICommand`）
抽成 `src/renderer/document/commands.ts`，两端共用：

- 桌面版：命令经 message-bus 从主进程/扩展窗口传来
- Web 版：命令在页内派发

这样快捷键、播放条、歌词浮层的行为两端完全一致。

### 3. 网页端外壳换成桌面端那套

- `src/web/index.tsx`：HashRouter + 同一张路由表 + Modal/Panel/ContextMenu 容器
- `src/web/app.tsx`：顶栏 + 页面区 + 歌词浮层 + 播放条
- `src/web/bootstrap.ts`：Web 版启动流程（没有本地音乐、没有下载器、没有拖放导入）
- 启动时重定向到「我喜欢」歌单（与桌面版一致）

路由表是桌面版的 13 条：`search/:query`、`plugin-manager-view`、
`musicsheet/:platform/:id`、`album/:platform/:id`、`artist/:platform/:id`、
`toplist`、`toplist-detail/:platform`、`recommend-sheets`、
`download`、`setting`、`theme`、`recently_play`。

### 4. 桌面专属功能的屏蔽

| 功能 | 处理 |
| --- | --- |
| 顶栏「迷你模式 / 最小化 / 最大化 / 关闭」 | Web 端隐藏 |
| 播放条「桌面歌词」 | Web 端隐藏（独立桌面窗口） |
| 播放条「可视化」 | 批次 4 改为页内浮层 |
| 侧边栏「下载管理 / 本地音乐」 | Web 端隐藏 |
| 歌曲行的「下载」按钮 | Web 端隐藏 |
| 右键菜单「下载 / 删除下载 / 在文件夹中显示」 | Web 端隐藏 |
| `core/local-music` | webpack alias 换成 Web 版空实现（chokidar worker 在浏览器里跑不了） |

### 5. 顺手修的两个真 bug

- **`short-cut` 的 filter 会抛错**：`event.target` 不一定是元素（派发到 `document` 上的事件），
  `target.dataset["capture"]` 直接抛 TypeError，整条快捷键链路失效。已加空值保护。
- **`Platform` 类型少了 `"web"`**：`getGlobalContext().platform` 之前只能取
  `NodeJS.Platform`，Web 端的 `"web"` 过不了类型检查。已在 `src/shared/global-context/type.d.ts` 补上。

---

## 批次 2：服务端主题包

主题包在桌面版是磁盘上的目录（`config.json` + `index.css` + `iframes/` + `imgs/`），
浏览器碰不到磁盘，所以整体托管到服务端：

- `src/server/theme.ts`：主题包的列出 / 当前 / 选中 / CSS / iframe / 静态资源 /
  远程安装（zip 解包）/ 卸载 / 内置主题播种
- `src/server/index.ts`：8 条 `/api/theme/*` 路由
- `src/web/bridge.ts`：选中主题后拉 CSS 注进 `<style id="themepack-node">`，
  主题里的 `@/` 资源路径改写成 `/api/theme/file?hash=…&name=…`

顺带修了一个 CSS 变量层的 bug：应用自身的默认变量用了 `html:root`（特异性 0,1,1），
与主题包撞在一起，主题包压不住应用变量。应用层改回 `:root`（0,1,0）后正常。

---

## 批次 3：端到端验证

逐项实测通过，无代码改动：

| 场景 | 结果 |
| --- | --- |
| 右键菜单 | 7 项全部出现（下一首播放 / 编辑信息 / 搜完整版 / 搜 MV / 修正时长 / 加入歌单 / 移除） |
| 编辑歌曲信息 | 弹窗预填标题作者专辑，改名后 UI 与 `GET /api/library/meta` 同步 |
| 搜索 MV | 列出哔哩哔哩MV 插件的 20 个候选 |
| 搜索完整版 | 列出「完整版搜索」插件的多个候选 |
| 校正时长 | 正确提示「没能拿到这首歌的时长，播放一次就会自动校正」 |
| MV 播放器 | 浮层打开，`<video>` 走 `/api/proxy`，音画进度同步 0:12/4:17 |

---

## 批次 4：卡拉OK / 听歌识曲 / 页内可视化

### 卡拉OK 层级 bug（两端都受影响）

`.karaoke-container` 硬编码了 `z-index: 999`，远低于顶栏（2000）与播放条（4000），
两层 UI 会浮在卡拉OK 界面之上 —— 界面被穿透，看着像「点不开」。

已按仓库约定把层级收进 `zIndexLevels`（`karaoke: 10010`），并让 `.karaoke-container`
用同一个值。**桌面端同样受益**。

### 听歌识曲

纯 Web API（`MediaRecorder` / `AudioContext` / `fetch`），
两端共用同一份实现，网页端无需改动；识别本身需要用户自备 audd.io token。

### 页内音乐可视化

桌面版把可视化做成独立窗口，浏览器没有多窗口能力，
所以改成覆盖在播放器上方的**页内浮层**。

- 效果引擎与 8 个效果**原样复用**桌面版那一份（`@renderer-visualization/core/`）
- 分析器、主题色同步、pull 取帧模型全部共用
  （网页端的 `src/web/message-bus.ts` 早就实现了这套接口，形状完全兼容）
- 显隐状态与 `visualization.enabled` 配置项绑成同一真相源：
  播放条按钮高亮、设置页勾选框、浮层显隐永远一致

分析器还补了一个 Web 专属问题：浏览器的自动播放策略会让分析用的 AudioContext
停在 `suspended`，analyser 拿不到数据（表现是「可视化没反应」）。
修法是在用户点「可视化」按钮的真实手势里 `resume()`，并在读帧时兜底重试。

### 顺手修的几个真 bug

- **`short-cut` 的 filter 会抛错**：`event.target` 不一定是元素（派发到 `document` 上的事件），
  `target.dataset["capture"]` 直接抛 TypeError，整条快捷键链路失效。已加空值保护。
- **`Platform` 类型少了 `"web"`**：`getGlobalContext().platform` 之前只能取
  `NodeJS.Platform`，Web 端的 `"web"` 过不了类型检查。已在 `src/shared/global-context/type.d.ts` 补上。
- **设置页「效果」标签渲染成对象**：`t("settings.visualization.effect")` 指向的是
  各效果选项组成的对象，i18next 直接把它返回了，界面显示成
  `key 'settings.visualization.effect (zh-CN)' returned an object`。
  已单独拆一个字符串键 `settings.visualization.effect_label`。

---

## 功能对照矩阵

图例：✅ 已具备　🟡 部分具备　❌ 桌面专属（浏览器无等价物）　⏳ 后续批次

### 顶栏与导航

| 功能 | 网页端 | 说明 |
| --- | --- | --- |
| 搜索框 + 搜索历史 | ✅ | |
| 前进/后退 | ✅ | |
| 关于（开发者的话） | ✅ | |
| 主题入口 | ✅ | 主题包由服务端托管（批次 2） |
| 设置入口 | ✅ | |
| 迷你模式 / 窗口按钮 | ❌ | 桌面窗口专属 |
| 侧边栏：排行榜 / 热门歌单 / 最近播放 | ✅ | |
| 侧边栏：插件管理 | ✅ | |
| 侧边栏：我的歌单（新建/重命名/删除/导出/导入） | ✅ | 导入导出走浏览器下载/选择 |
| 侧边栏：我的收藏（星标歌单） | ✅ | |
| 侧边栏：下载管理 / 本地音乐 | ❌ | 依赖本地磁盘 |

### 页面

| 功能 | 网页端 |
| --- | --- |
| 搜索结果（音乐/专辑/作者/歌单 分类） | ✅ |
| 本地歌单详情 | ✅ |
| 远程歌单详情（插件） | ✅ |
| 专辑详情 | ✅ |
| 艺人详情 | ✅ |
| 排行榜 / 榜单详情 | ✅ |
| 推荐歌单 | ✅ |
| 最近播放 | ✅ |
| 插件管理（安装/卸载/更新/订阅） | ✅ |
| 设置页（常规/播放/下载/歌词/插件/快捷键/网络/备份/可视化/关于） | ✅ |
| 主题页 | ✅ | 列表 / 预览 / 切换 / 远程安装 / 卸载（批次 2） |
| 下载页 / 本地音乐页 | ❌ 桌面专属 |

### 歌曲列表

| 功能 | 网页端 |
| --- | --- |
| 虚拟滚动长列表 | ✅ |
| 列可配置（时长/来源） | ✅ |
| 喜欢（红心） | ✅ |
| 下载按钮 | ❌ 桌面专属 |
| 右键菜单：下一首播放 / 编辑信息 / 搜完整版 / 搜 MV / 修正时长 / 加入歌单 / 移除 | ✅ |
| 右键菜单：下载 / 删除下载 / 在文件夹中显示 | ❌ 桌面专属 |
| 拖拽排序 | ✅ |

### 播放条

| 功能 | 网页端 |
| --- | --- |
| 播放/暂停、上一首/下一首、进度、音量 | ✅ |
| 音质切换 | ✅ |
| 倍速 | ✅ |
| 循环模式（顺序/单曲/随机） | ✅ |
| 播放队列面板 | ✅ |
| 定位到当前歌曲所在歌单 | ✅ |
| 歌曲详情浮层 | ✅ |
| 卡拉OK | ✅ |
| 音乐可视化（8 个效果） | ✅ | 桌面版是独立窗口，网页版改成页内浮层（批次 4） |
| 桌面歌词 | ❌ 桌面专属（独立桌面窗口） |

### 弹窗

| 弹窗 | 网页端 |
| --- | --- |
| 新建歌单 / 加入歌单 | ✅ |
| 通用输入 / 单选 / 二次确认 | ✅ |
| 插件订阅 | ✅ |
| 从插件导入歌单 | ✅ |
| 编辑歌曲信息 | ✅ |
| 搜索完整播放版本 | ✅ |
| 搜索 MV | ✅ |
| 搜索歌词 / 智能匹配歌词 | ✅ |
| 听歌识曲 | ✅ 需要 audd.io token（纯 Web API，两端同源） |
| 唱卡拉OK | ✅ |
| 应用内更新 / 本地目录监听 | ❌ 桌面专属 |

### 快捷键

| 类别 | 网页端 |
| --- | --- |
| 页内快捷键（22 条命令中 16 条有默认键位） | ✅ |
| 全局快捷键 | ❌ 浏览器没有系统级快捷键 |

---

## 验证

浏览器实测（`http://127.0.0.1:8788/`）：

| 场景 | 结果 |
| --- | --- |
| 打开首页 | 自动跳到「我喜欢」歌单，侧边栏 + 833 首歌正常渲染 |
| 歌单页点「播放」 | 队列 833 首，正常播放 |
| 播放队列面板 | 打开，显示「播放列表 (833首)」 |
| 歌曲详情浮层 | 打开，显示编曲/制作人/作词/作曲 |
| 设置页 | 10 个分区全部渲染 |
| 插件管理页 | 10 个插件全部列出 |
| 搜索「周杰伦」 | 多插件聚合结果 + 音乐/专辑/作者/歌单 分类页签 |
| 快捷键 Space / M / R | 暂停恢复、静音、循环模式切换均生效 |
| 主题页 | 3 套内置主题可列出、预览、切换；刷新后保持；路径穿越被挡 |
| 卡拉OK | 打开正常，扫光歌词 / 混音推子 / 跟唱按钮齐全，顶栏与播放条不再穿透 |
| 页内可视化 | 8 个效果可切换；bars 随音乐起伏，particle / fireworks / fluid 有动画 |
| 可视化开关 | 播放条按钮 ↔ 设置页勾选框 ↔ 浮层显隐 ↔ 配置项四者同步 |
| 控制台 | 无报错 |

`npx tsc --noEmit` 通过，`eslint --quiet` 0 error，`npm test` 78 passed。

---

## 后续批次

| 批次 | 内容 | 状态 |
| --- | --- | --- |
| 2 | 服务端主题包 API（列表 / 当前 / CSS / 远程安装），把主题页补齐 | ✅ 已完成 |
| 3 | MV 播放 / 完整版搜索 / 编辑信息 / 时长校正 的端到端验证 | ✅ 已完成 |
| 4 | 卡拉OK / 听歌识曲 / 页内可视化（把 8 个可视化效果内嵌到页面里） | ✅ 已完成 |

至此，网页版已具备桌面版的全部功能，
剩下的差异只有浏览器天然做不到的三类：独立桌面窗口、本地磁盘、系统级快捷键。
