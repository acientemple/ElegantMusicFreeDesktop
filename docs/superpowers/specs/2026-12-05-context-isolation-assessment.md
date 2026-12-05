# contextIsolation 可行性评估与决策（桌面播放器）

> 2026-12-05。对应 `docs/desktop-audit.md` 四、建议优先级里最后一项未完成的
> **P2「评估 contextIsolation 可行性」**。本文是评估结论与后续路线，不是改造方案。

---

## 0. 结论摘要

| 问题 | 结论 |
| --- | --- |
| 主 / 歌词 / 迷你窗口是否需要「迁移到 contextIsolation」？ | **不需要。已经生效。** Electron 25 默认 `contextIsolation: true`，真机实测 main world 取不到任何 Node 全局，11 个 `contextBridge` 桥接键正常可用。 |
| 审计 2.2 节「所有窗口关闭 Node 隔离」是否成立？ | **部分失真。** 未显式声明 ≠ 关闭；XSS 直接等价于本机代码执行的判断需要按实测收窄。 |
| 真正剩下的待办是什么？ | 不是「开隔离」，而是 **显式化配置 + 收敛残余权限面**（`webSecurity:false`、`nodeIntegrationInWorker`、`sandbox:false`、插件来源）。 |
| 本轮做什么？ | 三个窗口显式写 `contextIsolation: true`（固化现状、防升级漂移），订正文档，产出本评估。**不改 `nodeIntegration` / `webSecurity` / `sandbox`。** |
| 全量沙箱化要不要做？ | **本阶段不做。** 受 asset-relocator 注入 `__dirname` 阻塞，需先改 webpack.rules，会影响 `better-sqlite3` / `sharp` 原生模块加载（详见窗口创建处注释）。 |

---

## 1. 评估目标与约束

- **对象**：Electron `25.3.0` 桌面播放器，主窗口 / 歌词窗口 / 迷你窗口 / 可视化窗口。
- **硬约束**（来自 `AGENTS.md` / `CLAUDE.md`）：绝不动播放器音频路径；插件生态依赖 preload 桥；便携版打包链不可破坏。
- **不在范围**：代码签名（需证书）、网络端 / Web 播放器（按用户要求延后）、Electron 集成层自动化测试。
- **判据**：CDP `Runtime.evaluate` 默认在 **main world** 执行；若 main world 拿不到 `require`/`process`/`module`/`Buffer`/`global`，而 `contextBridge` 暴露的键可读，则隔离成立。

---

## 2. 真机实测证据（2026-12-05，CDP 9225）

用 `npm run verify:isolation`（持久脚本 `scripts/verify-window-isolation.js`）启动便携版并对主窗口执行：

```js
(() => ({
  require: typeof window.require,
  process: typeof window.process,
  module:  typeof window.module,
  Buffer:  typeof window.Buffer,
  global:  typeof window.global,
  bridgeKeys: Object.getOwnPropertyNames(window).filter(k => k.startsWith("@shared")),
}))()
```

实测结果：

| 项 | 值 |
| --- | --- |
| `window.require` | `undefined` |
| `window.process` / `module` / `Buffer` / `global` | `undefined` |
| `@shared/*` 桥接键 | **11 个全部可用**（i18n / global-context / themepack / app-config / utils / window-drag / window-resize / service-manager / plugin-manager / message-bus/main / short-cut） |
| `window.path` 桥接 | `object`（`common-preload.ts` 暴露） |
| Browser | `Chrome/114.0.5735.199`（Electron 25.3.0） |

**结论**：`contextIsolation` 已在事实上生效，Node 能力只存在于 isolated world（preload），
renderer 的 main world 与它隔离；`contextBridge + window["@shared/xxx"]` 这套架构本来就是
为隔离设计的，可视化窗口以 `nodeIntegration:false + contextIsolation:true` 运行正常也印证了这点。

---

## 3. 代码事实核对

| 位置 | 配置 |
| --- | --- |
| 主窗口 `window-manager/index.ts:142` | `nodeIntegration:true`、`nodeIntegrationInWorker:true`、`webSecurity:false`、`sandbox:false`、`webviewTag:true`，**未显式写 contextIsolation** |
| 歌词窗口 `:316` | `nodeIntegration:true`、`webSecurity:false`、`sandbox:false`，**未显式写** |
| 迷你窗口 `:463` | `nodeIntegration:true`、`nodeIntegrationInWorker:true`、`webSecurity:false`、`sandbox:false`，**未显式写** |
| 可视化窗口 `:576` | `nodeIntegration:false` + `contextIsolation:true` + `sandbox:false`（唯一显式声明的） |

其它关键事实：

- preload 侧 **35 处** `contextBridge.exposeInMainWorld`（`common-preload.ts` + 各 `shared/*/preload`）。
- renderer 侧 **15 处** `window["@shared/xxx"]` 读取（`shared/*/renderer.ts`、`WindowResize` 等）。
- renderer 里唯一的 `require()` 是 `SvgAsset/index.tsx:91` 的
  `require(\`@/assets/icons/${iconName}.svg\`)` —— **webpack 编译期动态 require**，
  由 `__webpack_require__` 处理，不是运行时 Node `require`，不构成迁移阻塞。
- **Electron 12+ `contextIsolation` 默认 `true`**，且与 `nodeIntegration` 取值无关。

---

## 4. 文档失真订正

| 文档 | 原表述 | 订正 |
| --- | --- | --- |
| `desktop-audit.md` 2.2 节标题 / 分析 | 「所有窗口关闭 Node 隔离与沙箱」「renderer 直接拿完整 Node 权限，任何 XSS 都等价于本机代码执行」 | main world 已被隔离、无 Node 全局；真实残余风险是 `webSecurity:false` 与 isolated world 里的 Node 能力，不能笼统说「无隔离」 |
| `desktop-audit.md` 四、优先级表 | P2「评估 contextIsolation 可行性」＝待办 | 改为「✅ 已评估并显式化」，结论指向本文 |
| `CLAUDE.md:161` | 可视化窗口是「**唯一** `nodeIntegration:false` + `contextIsolation:true` 的渲染进程」 | 「唯一显式声明并关闭 Node 集成」；其余三窗口 `contextIsolation` 亦为 `true`（默认），只是 `nodeIntegration:true` |
| `CLAUDE.md:306` | 「窗口的渲染进程比主窗口更严格：`nodeIntegration:false` + `contextIsolation:true`」 | 补一句「三窗口默认已隔离，差别在 Node 集成与 `webSecurity`」 |

> 这类「未显式声明被当成关闭」的误读，和上一轮修正的 `sandbox:true/false` 是同一类坑，
> 一并订正，避免后续再按错误前提排期。

---

## 5. 方案对比

| 方案 | 内容 | 投入 | 收益 | 风险 | 决策 |
| --- | --- | --- | --- | --- | --- |
| **A 显式化 + 文档订正** | 三窗口显式 `contextIsolation:true`，保留其余配置不变 | 小（半天内） | 消除隐式默认值依赖、防 Electron 升级漂移；文档与事实对齐 | **极低**：显式写的值等于当前默认值，行为不变 | ✅ **本轮采纳** |
| **B 逐窗口关闭 `nodeIntegration`** | 主 / 歌词 / 迷你改 `nodeIntegration:false` | 中 | 缩小 isolated world 的 Node 攻击面 | 中：需逐个确认 preload 与插件不依赖 Node（`@shared/database` 等历史代码、动态 `require`） | 下一阶段，先做依赖面清单 |
| **C 全量 `sandbox:true`** | 先改 webpack.rules 排除 asset-relocator 注入 | 大 | 根本性进程隔离 | **高**：会影响 `better-sqlite3` / `sharp` 原生模块加载，可能白屏 | 暂不实施，列为长期项 |
| **D 维持原状** | 什么都不改 | 0 | 0 | 中：依赖默认值，Electron 升级或他人改动配置时易静默失守；文档继续误导 | 不采纳 |

---

## 6. 残余风险清单（按优先级，均不在本轮改动范围）

1. **`webSecurity:false` ×3**：禁用同源策略，`file://` 页面可读任意远程 / 本地资源。
   改 `true` 前必须先列出所有跨域请求（插件 CDN、封面图、音源、歌词），逐个加白名单或走主进程代理。
2. **`nodeIntegrationInWorker:true` ×2**（主 / 迷你）：Web Worker 内保留 Node 能力。
3. **`sandbox:false`（全窗口）**：已知受 `@vercel/webpack-asset-relocator-loader` 注入
   `__dirname + "/native_modules/"` 阻塞，代码注释有完整记录。
4. **插件来源**：插件脚本由第三方编写，preload/isolated world 有能力；需明确只加载可信来源
   （2.2 节原建议仍然有效）。
5. **显式性缺失**：本轮已修（方案 A）。

---

## 7. 本轮落地与验证方式

**改动**：

- `src/main/window-manager/index.ts` 三处 `webPreferences` 各加一行
  `contextIsolation: true` + 简短注释，**不动任何其它配置、不动音频链路**。
- 新增 `scripts/verify-window-isolation.js` + `npm run verify:isolation`：把第 2 节的
  探针固化成 13 项可复验断言，防止以后改配置 / 升级 Electron 后静默失守。
- 订正 `docs/desktop-audit.md` 2.2 节与优先级表、`CLAUDE.md` 两处失真描述。

**验证（必须全过才算完成）**：

| 层次 | 命令 / 手段 | 期望 |
| --- | --- | --- |
| 静态 | `npm test`、`npx tsc --noEmit`、`npx eslint ./src`、`npm run verify:conventions` | 全过、0 error |
| 产物 | `npm run package` → `npm run deploy:portable` | EXIT=0，产物含 `contextIsolation:!0`（webpack 压缩后形式）共 4 处 |
| 真机 | `npm run verify:desktop` | 7/7 |
| 隔离复验 | `npm run verify:isolation` | 13 项全过；`require` 等仍为 `undefined`、桥接键齐全（证明显式化没改变行为） |

**回滚**：删掉这三行即回到隐式默认值，行为完全一致；验证脚本与文档订正可独立保留。

---

## 8. 分阶段路线（后续，非本轮承诺）

| 阶段 | 目标 | 前置条件 |
| --- | --- | --- |
| 1（本轮） | 显式化 + 文档订正 + 评估结论 | — |
| 2 | `webSecurity` 影响面清单 → 逐窗口改 `true` | 梳理所有跨域请求；准备主进程代理兜底 |
| 3 | 关闭 `nodeIntegrationInWorker`，评估 `nodeIntegration:false` | preload / 插件 Node 依赖清单 |
| 4 | 评估 `sandbox:true` | 先解决 asset-relocator 注入，验证原生模块加载 |
| 5 | Electron 集成层自动化测试（多窗口冒烟） | 真机 CDP 已可用（2026-12-05 修复） |

---

## 9. 常见坑

- **别把「配置里没写」当成「值为 false」**：Electron 的 `contextIsolation` / `sandbox` 默认值
  随版本变过，排期前先看版本与默认值，最好真机 evaluate 一次。
- **别只改源码就宣布完成**：本改动在 main 进程，必须重新 `package` + `deploy:portable`，
  否则 `verify:desktop` 测的仍是旧产物，验证无效。
- **别顺手改 `webSecurity`**：它看起来只差一个布尔值，实际会让插件、封面、音源请求集体失败，
  必须单独一个变更 + 真机回归。
- **便携版启动**：宿主 Electron IDE 会注入 `ELECTRON_RUN_AS_NODE=1`，手工启动要
  `env -u ELECTRON_RUN_AS_NODE`；`verify:desktop` 已内置处理（见 `PITFALLS.md` B6 / B7）。
