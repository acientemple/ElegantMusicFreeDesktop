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

### 2.1 【高】自更新器无完整性校验 ✅ 已修复（2026-12-05）

**原位置**：`src/main/updater/index.ts`、`extract.ts`

**原现象**：更新流程为
```
fetchGitHubReleases → 下载 zip → extractZip → locateAppRoot → 覆盖安装
```
全程**没有 SHA256 校验，也没有代码签名验证**。

源码里 `grep -rn "sha256|signature|integrity|verify" src/main/updater/`
在运行时代码中零命中（只有本地补发脚本 `scripts/` 里才有 hash 校验）。

**风险**：GitHub Release 若被投毒、下载链路被劫持、或 CDN 缓存污染，
恶意 zip 会被解压覆盖到用户安装目录并以应用权限运行。

**已实施方案**：

新增 `src/main/updater/verify/` 模块（纯逻辑 + I/O 分层）：

| 文件 | 职责 |
| --- | --- |
| `verify/pure.ts` | 摘要解析、闸门判定、比对、短显示、tag 解析（零依赖） |
| `verify/pure.test.ts` | 22 项单测 |
| `verify/index.ts` | 流式 SHA256、GitHub 摘要查询 |

1. **期望值由主进程独立获取**：不采信渲染进程传入的任何摘要，
   而是用资产地址反查 tag，调 `releases/tags/<tag>` 取 `assets[].digest`。
   渲染进程即使被篡改，也拿不到「能通过校验的假摘要」。
2. **下载时流式计算 SHA256**：在 `data` 事件里同步喂给
   `createHash("sha256")`，不额外读一遍磁盘（更新包上百 MB）。
3. **不符即中止**：校验失败删除文件、抛错、状态置 `error`，绝不进入解压。
4. **安装前兜底复验**：下载完成到点击安装之间磁盘文件可能被换掉，
   `install()` 入口再核对一次摘要，且期望值重新向 GitHub 查询。
5. **没有摘要就不装**：解析不出合法 `sha256` 时 `installable` 置 false，
   界面引导用户到发布页手动下载 —— 按审计要求「明确告警而非静默跳过」。

**顺带修掉的隐性缺陷**：`selectBestCandidate` 按 semver 只比大小，
`version.json` 源候选排在前面且不带 `assetName`，
同版本时 GitHub 候选不替换它 → `assetName` 为空 → `installable` 恒为 false
→ 自动更新路径根本走不通，SHA256 校验也没有执行机会。
现改为同版本时按「完整度评分」（有资产 +2、有摘要 +1）取更完整的那个。

**验证**：
- `npm test` 631 项全过（原 603 项，新增 28 项）
- `npx tsc --noEmit` 无错误；`npx eslint ./src` 0 error（245 历史 warning）
- `npm run verify:conventions` 通过（i18n 三语 key 同步 + pure 模块零依赖与单测配套）
- `npx electron-forge package` 打包通过，产物中确认含新校验逻辑
- 本地验证四条分支：一致→放行 / 不一致→中止 / 截断→中止 / 缺摘要→中止
- 篡改模拟：下载流中改 1 字节即被拦截

**仍存局限**：SHA256 只能防传输链路与缓存污染，
不能防「Release 资产本身被投毒」——攻击者若能改 Release，也能同时改 digest。
彻底解决需要代码签名（GPG/代码签名证书），不在本次范围。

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

| 优先级 | 项 | 投入 | 收益 | 状态 |
| --- | --- | --- | --- | --- |
| P0 | 更新器加 SHA256 校验 | 小（半天） | 阻断供应链攻击 | ✅ 已完成 2026-12-05 |
| P1 | 权限请求按类型/来源白名单 | 小 | 收敛插件权限面 | 待办 |
| P1 | 歌单恢复输入校验 + 事务性 | 中 | 防止数据损坏 | 待办 |
| P2 | 长生命周期监听器 dispose 契约 | 中 | 消除潜在累积 | 待办 |
| P2 | 评估 contextIsolation 可行性 | 大 | 根本性安全提升 | 待办 |
| P3 | 高风险模块补测试 | 中 | 长期质量 | 待办 |

---

## 五、说明

本报告基于**静态代码审视**，未做动态渗透测试或运行时性能剖析。
「问题」指可改进点，不代表当前版本存在可被利用的漏洞。
上游 MusicFree 的设计取舍（如 nodeIntegration）有其历史原因，
本报告只评估其在本定制版使用场景下的风险。
