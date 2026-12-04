# 桌面播放器架构与功能审视报告

审视日期：2026-12-05
审视对象：MusicFreeDesktop（BaiduDock 定制版）
代码规模：534 个 TS/TSX 源文件，60 个测试文件
技术栈：Electron 25 / React 18 / TypeScript 5 / Dexie（IndexedDB）

---

## 一、架构概览

```
┌─────────────────────────────────────────────────────┐
│ 主进程（src/main）                                   │
│  ├─ window-manager     4 类窗口（主/歌词/迷你/可视化）  │
│  ├─ tray-manager       系统托盘                       │
│  ├─ updater            GitHub Release 自更新          │
│  ├─ proxy-config       系统代理探测                    │
│  ├─ source-health      音源健康探测                    │
│  ├─ deep-link          musicfree:// 协议               │
│  └─ native_modules     Windows 缩略图工具栏            │
├─────────────────────────────────────────────────────┤
│ Preload（src/preload） — 4 个上下文桥                  │
├─────────────────────────────────────────────────────┤
│ 渲染进程 ×4                                          │
│  ├─ renderer           主界面（React）                 │
│  ├─ renderer-lrc       桌面歌词                       │
│  ├─ renderer-minimode  迷你模式                       │
│  └─ renderer-visualization 可视化独立窗口              │
├─────────────────────────────────────────────────────┤
│ 共享层（src/shared）                                  │
│  ├─ plugin-manager    插件系统                       │
│  ├─ service-manager   请求转发器                      │
│  ├─ message-bus       跨进程状态                      │
│  └─ app-config / i18n / logger                       │
└─────────────────────────────────────────────────────┘
```

**总体评价**：模块划分清晰，纯逻辑与 I/O 分离（`pure.ts` + `pure.test.ts`
模式贯彻得很好），多窗口职责独立。上游 MusicFree 的架构底子扎实。

---

## 二、发现的问题（按严重程度排序）

### 2.1 【高】自更新器无完整性校验

**位置**：`src/main/updater/index.ts`、`extract.ts`

**现象**：更新流程为
```
fetchGitHubReleases → 下载 zip → extractZip → locateAppRoot → 覆盖安装
```
全程**没有 SHA256 校验，也没有代码签名验证**。

源码里 `grep -rn "sha256|signature|integrity|verify" src/main/updater/`
在运行时代码中零命中（只有本地补发脚本 `scripts/` 里才有 hash 校验）。

**风险**：GitHub Release 若被投毒、下载链路被劫持、或 CDN 缓存污染，
恶意 zip 会被解压覆盖到用户安装目录并以应用权限运行。

**修复路径**（已核实可行性）：
1. `fetchGithubReleases()` 当前没解析 `assets[].digest`——GitHub API 已返回
   形如 `sha256:abc123...` 的字段，加上即可
2. `download()` 用 `axios` 流式下载，可在 `data` 事件里同步喂给
   `createHash("sha256")`，不额外读一遍磁盘
3. 写完后比对，不符则删除文件并报错

全程改动集中在一个文件，成本极低。这是投入产出比最高的一项安全改进。

**注意**：便携 zip 与安装包的 hash 不同（安装包由本地 Inno Setup 构建），
需按 asset 名称区分——CI 产出的 `*-portable.zip` 有 digest，
本地补发的安装包 asset 可能没有，无 digest 时应明确告警而非静默跳过。

---

### 2.2 【高】所有窗口关闭 Node 隔离与沙箱

**位置**：`src/main/window-manager/index.ts:130-137, 304-309, 451-456`；

```ts
webPreferences: {
    nodeIntegration: true,
    nodeIntegrationInWorker: true,
    webSecurity: false,
    sandbox: false,
    webviewTag: true,
}
```

**分析**：这是上游遗留设计——插件需要 `require()` 与本地文件能力，
所以 renderer 直接拿完整 Node 权限。代价是：
- 任何 XSS 都等价于本机代码执行
- 插件与渲染进程无权限边界（插件由第三方编写）

**建议**：完全隔离需要重构插件 API（工作量大），短期至少：
- 对主窗口评估 `contextIsolation: true` 的可行性
- 明确约束插件来源，只加载可信插件

---

### 2.3 【中】权限请求全部放行

**位置**：`src/main/index.ts:189-195`

```ts
session.defaultSession.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(true)
);
```

**说明**：注释称「与 Electron 默认行为一致」。功能上是为了声音识别歌词
调用麦克风。但当前实现是**所有权限、所有来源一律放行**——包括任意插件
页面发起的定位、通知、媒体访问请求。

**建议**：按 permission 类型与来源 origin 做白名单，至少麦克风单独放行。

---

### 2.4 【中】歌单恢复无事务性 + 输入未校验

**位置**：`src/renderer/core/backup-resume/index.ts`

两个问题：

1. **输入未校验**：`const allSheets = dataObj.musicSheets` 未检查存在性，
   导入格式错误的 JSON 会在 `for...of undefined` 抛错，且错误信息不友好。
2. **非事务性**：`overwrite=true` 时先导入新歌单，最后才删旧歌单
   （第 45-49 行）。若中途出错，用户可能得到新旧混合的歌单——
   数据比操作前更乱，且无法回滚。

**建议**：导入前先完整校验数据结构；overwrite 采用「先备份→替换→失败回滚」。

---

### 2.5 【中】事件监听器清理不充分

**数据**：`src/renderer/core/track-player/` 与 `src/main/` 中
29 处 `on()` / `addEventListener()`，仅 2 处显式 `off()` / `removeListener()`。

**分析**：多数监听器绑定在生命周期与组件一致的对象（如 `audio` 元素、
BrowserWindow），进程退出时自动释放，不算真正泄漏。但 `messageBus`、
全局快捷键、配置变更监听这类**长生命周期订阅**若重复注册会累积。

**建议**：对 `config.onConfigUpdated`、`messageBus.on*` 提供 dispose 契约，
在 `destroy()` 路径统一调用。

---

### 2.6 【低】测试覆盖偏窄

534 个源文件对应 60 个测试文件（约 11%），且集中在纯逻辑模块
（`proxy`、`updater`、`source-fallback`、`visualization`）。
主进程窗口管理、插件系统、数据层几乎没有自动化测试。

**说明**：这类 Electron 应用集成测试成本高，纯逻辑优先测试是合理取舍。
但更新器（1417 行）与插件系统属于高风险区，值得补更多边界测试。

---

## 三、已确认做得好的地方

| 项 | 说明 |
| --- | --- |
| pure.ts 模式 | 纯逻辑与 I/O 彻底分离，测试可直接 node:test 加载 |
| 双段超时 | 代理建连 15s + 首字节 10s，区分 502/504 语义 |
| 版本归一化 | 能剥 `mf-v` 前缀，修过「检查更新永远显示最新」的 bug |
| 音源探测 | 错峰发起（hedged request）+ 整体预算控制 |
| 断流检测 | 用「进度不前进」识别静默断流，自动换源 |
| 便携版识别 | 检测 `portable/` 目录自动切换 userData 路径 |
| 多窗口独立 | 歌词/迷你/可视化各自窗口，互不阻塞 |
| 隐私治理 | 有 `scan-privacy-history.py` 等工具扫全历史 blob |

---

## 四、建议优先级

| 优先级 | 项 | 投入 | 收益 |
| --- | --- | --- | --- |
| P0 | 更新器加 SHA256 校验 | 小（半天） | 阻断供应链攻击 |
| P1 | 权限请求按类型/来源白名单 | 小 | 收敛插件权限面 |
| P1 | 歌单恢复输入校验 + 事务性 | 中 | 防止数据损坏 |
| P2 | 长生命周期监听器 dispose 契约 | 中 | 消除潜在累积 |
| P2 | 评估 contextIsolation 可行性 | 大 | 根本性安全提升 |
| P3 | 高风险模块补测试 | 中 | 长期质量 |

---

## 五、说明

本报告基于**静态代码审视**，未做动态渗透测试或运行时性能剖析。
「问题」指可改进点，不代表当前版本存在可被利用的漏洞。
上游 MusicFree 的设计取舍（如 nodeIntegration）有其历史原因，
本报告只评估其在本定制版使用场景下的风险。
