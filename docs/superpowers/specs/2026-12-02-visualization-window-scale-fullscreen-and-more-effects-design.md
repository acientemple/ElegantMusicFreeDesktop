# 可视化窗口缩放/全屏 + 更多视觉效果 设计文档

日期：2026-12-02
状态：已实现

## 1. 意图与背景

用户对现有可视化提出四点要求：

1. **可视化图形要能够自由缩放** —— 现在可视化窗口是写死的 480×300（`resizable: false`）。
2. **可以全屏化**，且**全屏时不要透明** —— 现在窗口是 `transparent: true` 的悬浮小窗，
   全屏后如果还透明，看到的是桌面壁纸，不是画面。
3. **增加更多视觉效果**，参考 Windows Media Player 与 SoundSpectrum 的经典形态。
4. **听歌时一定要有冲击感** —— 现在的效果大多是「平滑起伏」，节拍来了画面几乎没反应。

已有 10 个效果（bars / oscilloscope / spectrum / particle / geometry / fluid / battery /
fireworks / wireframe / scenery）都遵守同一条铁律：**共用同一份 `IAudioFrame`，
每个效果一个文件 + 注册表一行**，引擎不因效果数量而变复杂。

## 2. 目标

1. 可视化窗口可以像主窗口一样**拖边缘自由缩放**，尺寸会被记住。
2. 可视化窗口可以**一键全屏**；全屏时**画面完全不透明**。
3. 右键可视化窗口弹出**原生菜单**：换效果、切窗口尺寸、全屏、关闭。
4. 新增 **6 个**效果，总数达到 16 个，覆盖 WMP 与 SoundSpectrum 的经典形态。
5. 新效果与部分旧效果接入**统一的冲击机制**：节拍瞬间爆闪 + 画面推近 + 抖动 + 残影。

## 3. 非目标

- 不做 WebGL / 真正的 3D 引擎（现有引擎是 Canvas 2D，保持一致）。
- 不做多预设随机轮换（效果内部预留扩展位，先把形态做准）。
- 不改播放链路、不碰音量模型、不影响主窗口帧率。
- 可视化窗口**不做**鼠标穿透（现在也没做，桌面歌词才有）。

## 4. 反目标

- **缩放后画面拉伸变形**：canvas 必须跟着窗口尺寸走（DPR 换算沿用 `fitCanvas`）。
- **全屏还是透明**：全屏时若能看到桌面壁纸，就算失败。
- **拖边缘时窗口乱跑**：窗口同时有「全窗口拖拽」和「边缘缩放」两套手势，必须互不打架。
- **新效果只是换个颜色的旧效果**：新效果要有各自独立的形态语言。
- **冲击感靠抖一下就完**：冲击必须同时作用在**亮度、尺度、位置**三个维度上。

## 5. 约束（已探明的代码事实）

| 事实 | 出处 | 影响 |
| --- | --- | --- |
| 可视化窗口 `resizable: false`、尺寸写死 480×300、只记位置 | `src/main/window-manager/index.ts:528-607` | 要改成可缩放并新增尺寸配置键 |
| `calculateResizeBounds` 硬编码 `mainWindowMinSize`(400×320) | `src/common/window-resize-util.ts:56,62` | 必须加可选 `minSize` 参数，否则可视化窗口缩不到 400×320 以下 |
| window-resize 的 IPC 用 `BrowserWindow.fromWebContents(evt.sender)` 定位窗口 | `src/shared/window-resize/main.ts` | **主进程不用改**，只要可视化窗口的 preload 引入这个桥 |
| 可视化窗口是独立 webpack entry，`preload` 是精简版 | `src/preload/visualization.ts` | 缩放条要**复制**一份到 `src/renderer-visualization/components/`，不能跨 bundle 引主窗口代码 |
| 窗口拖拽是 Win32 `WM_MOUSEMOVE` 全窗口 hook（`MK_LBUTTON` 判定） | `src/shared/window-drag/main.ts:43-88` | 边缘缩放条也是左键 → **两套手势会打架**，必须加排除区 |
| 全仓库没有任何 `setFullScreen` 调用 | — | 要新写主进程 API + IPC |
| 渲染进程内自绘菜单依赖主窗口样式与 hooks | `src/renderer/components/ContextMenu/` | 右键菜单改用**主进程原生 `Menu`**（托盘菜单已有先例） |
| 引擎每帧无条件 `clearRect` | `src/renderer-visualization/core/engine.ts:146` | 残影（trail）需要给效果接口加一个 `trail` 字段 |
| 引擎的 `IEngineOptions` 由页面注入「怎么拿」的数据 | 同上 | 全屏不透明底色用 `getOpaque()` 注入，无需重建引擎 |
| AppConfig 是**扁平键**，`setConfig(patch)` | `src/shared/app-config/renderer.ts:57` | 新增 `private.visualizationWindowSize` 扁平键 |
| 网页版浮层是页内元素，浏览器没有多窗口 | `src/web/components/VisualizationOverlay.tsx` | 网页版的「全屏」用 Fullscreen API，尺寸用档位 |

## 6. 设计

### 6.1 桌面：窗口可缩放

- `resizable: true`，新增 `minWidth/minHeight` = `visualizationWindowMinSize`(320×200)。
- 尺寸初始值读 `private.visualizationWindowSize`（默认 480×300），`resize` 事件防抖后写回。
- `calculateResizeBounds` 增加可选参数 `minSize`，默认仍是 `mainWindowMinSize`（主窗口行为不变）。
- 缩放条组件复制到 `src/renderer-visualization/components/WindowResize/`：
  pointer 事件 + `setPointerCapture`（与主窗口一致），SCSS 里 `-webkit-app-region: no-drag`。

### 6.2 桌面：拖拽与缩放不打架

Win32 拖拽 hook 只知道坐标，不知道 DOM。给它加一个可选回调
`shouldIgnore(x, y) -> boolean`：命中**窗口边缘 10px 内**（`windowResizeEdgeThreshold`）就返回 true，
本次按下不拖窗口，一直忽略到松手。缩放条正好在这些边缘上，两者天然错开。

### 6.3 桌面：全屏 + 全屏不透明

- 主进程：`setFullScreen(enabled)` / `isFullScreen()`。
- **Windows 上不能只信 `win.isFullScreen()`**：无边框窗口（`frame: false`）进全屏时
  Electron 只是把窗口铺到显示器大小，`isFullScreen()` 仍是 false，`enter-full-screen`
  带回来的状态也不可靠。所以主进程自己记一份全屏状态，并在 Windows 上
  **手动把窗口边界设成显示器大小**（退出时还原原边界）。其它平台走 Electron 原生全屏。
- **显示器矩形由渲染进程上报**（`window.screen`）：渲染进程的
  `screen.availLeft/availTop/width/height` 与主进程的 `win.getBounds()`
  是同一套坐标系（DIP），可以直接拿来当全屏矩形。
  主进程自己用 `screen.getDisplayMatching()` 算不行：多显示器 + 不同缩放系数的机器上
  它算出来的矩形会落到别的显示器上，实测表现为「全屏了但只铺满屏幕的一小块」。
- **全屏时不把尺寸记进配置**：全屏期间窗口是铺满显示器的，那个尺寸不是用户想要的
  窗口大小，记下来会让下次开出来的窗口直接占满屏幕。
- 全屏时渲染进程给 `html/body` 加 `visualization-fullscreen`，
  底色用**主题的背景色**（与引擎在画布底下铺的那层一致，两边不留色差）→ 整屏不透明，看不到桌面壁纸。
- 全屏时隐藏缩放条；鼠标静止 2 秒后隐藏光标（沉浸感）。
- F11 快捷键切换；右键菜单里也有「全屏」。

### 6.4 桌面：右键菜单（原生）

主进程 `Menu.buildFromTemplate` + `popup({ window })`（不传坐标：原生菜单默认弹在鼠标处）。
菜单内容由渲染进程组装好再发过来（渲染进程有 i18n，主进程没有）：

```
效果 ▸ 随机轮换 / 条形频谱 / … / 立体场景   （radio，当前项打勾）
窗口大小 ▸ 小 360×240 / 中 480×300 / 大 720×450
全屏                                          （点击切换）
关闭可视化窗口
```

### 6.5 冲击机制（共享）

`src/renderer-visualization/core/effects/shared/pure.ts` 增加：

- `createImpulseTracker()` —— 节拍 → `pulse / flash / shake / zoom` 四个量，
  节拍瞬间跳起、随后快速衰减（flash 0.78、shake 0.82、pulse 0.86 每帧衰减）。
- `computeSpectrumBands(profile)` —— 把频谱剖面分成 low / mid / high 三段能量。

效果接口 `IVisualizationEffect` 增加两个可选字段：

- `trail?: number` —— **每帧擦掉旧画面的比例**（0 = 引擎清屏；>0 = 引擎不清屏，
  改用 `destination-out` 把上一帧的透明度削掉一点，于是拖出余韵）。
  引擎据此决定要不要 `clearRect`，效果自己不用管擦除。

  **为什么不用「刷一层背景色」**：那样在浅色主题下等于刷了层白，
  再叠加上效果自己的 `lighter` 混合，画面会直接糊成一片纯白（实测过）。
  削透明度与主题深浅无关，两种主题下表现一致。

- `trail` 的语义是「擦除比例」，**越小残影越长**（0.03 只剩一丝，0.2 几乎立刻干净）。

### 6.6 新增 6 个效果

| id | 中文名 | 形态 | 冲击点 |
| --- | --- | --- | --- |
| `pulse` | 脉冲冲击 | 同心圆环从中心炸开、扩散、消散 | 节拍生成新环 + 残影 |
| `tunnel` | 穿梭隧道 | 一圈圈环沿 Z 轴朝观众冲来，环被频谱调出锯齿 | 节拍时推进速度骤增 + 视野推近 |
| `rays` | 光芒四射 | 从中心放射的光线，长度随频谱 | 节拍爆发 + 爆闪 + 中心亮核 |
| `kaleido` | 万花筒 | 频谱做 6 路镜像，旋转成花纹 | 节拍时整体缩放脉冲 |
| `ribbon` | 光带 | 三维波形带沿 Z 轴铺开，相机沿轴看 | 节拍时波形高度爆发 |
| `aurora` | 极光 | 多层流动光幕 | 低频控制亮度起伏 + 爆闪 |

每个效果一个文件 + 注册表一行；纯数学部分拆到同名 `pure.ts` 并配 `pure.test.ts`。

**极光为什么不用 `lighter`（加色）**：光幕是好几层摞在一起的，而残影是「每帧只擦掉一点」
的慢速衰减 —— 加色混合下颜色会一路累积，几层帘子最后糊成一片纯白（实测过）。
所以极光用普通半透明叠加（亮度有上限），并把渐变范围夹回画布内
（光幕可能比屏幕还高，不夹的话可见区域全落在渐变最亮的一头，同样糊成一片）。

### 6.7 网页版

- 浮层右上角加「全屏」按钮 → `element.requestFullscreen()`（浏览器要求用户手势，按钮满足）。
- 浮层加三档尺寸（小 / 中 / 大），用 CSS 变量控制宽高。
- 全屏时浮层铺满视口，底色不透明。

## 7. 改动清单

| 层 | 文件 |
| --- | --- |
| 常量 | `src/common/constant.ts`（最小/默认尺寸）、`src/common/window-resize-util.ts`（minSize 参数） |
| 主进程 | `src/main/window-manager/index.ts`（可缩放、尺寸记忆、全屏 API、原生菜单） |
| 主进程 | `src/shared/visualization-window/{main,preload,renderer}.ts`（新建模块） |
| 主进程 | `src/shared/window-drag/main.ts`（边缘排除区） |
| 类型 | `src/types/app-config.d.ts`、`src/types/main/window-manager.d.ts` |
| 渲染 | `src/preload/visualization.ts`（加 window-resize + 新模块） |
| 渲染 | `src/renderer-visualization/components/WindowResize/`（新建） |
| 渲染 | `src/renderer-visualization/pages/index.tsx` + `index.scss`（缩放条、右键、全屏、底色） |
| 引擎 | `src/renderer-visualization/core/types.ts`、`core/engine.ts`（trail、getOpaque） |
| 效果 | `core/effects/{pulse,tunnel,rays,kaleido,ribbon,aurora}.ts` + `core/effects/shared/pure.ts` |
| 网页 | `src/web/components/VisualizationOverlay.tsx` + `.scss` |
| 文案 | `res/lang/{zh-CN,en-US,zh-TW}.json` |

## 8. 验证

1. `npx tsc --noEmit`、`npm test`、`npm run lint`、`npm run verify:conventions` 全绿。
2. 桌面版实测（CDP 驱动真实 exe）：拖边缘缩放、右键菜单换效果、全屏、全屏不透明、6 个新效果截图。
3. 网页版实测：浮层全屏、尺寸档位、新效果截图。
4. 重新打包并部署 `release/portable`。
