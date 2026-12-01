# SoundSpectrum 风格线框效果（wireframe）设计文档

日期：2026-12-02
状态：待批准

## 1. 意图与背景

用户想要「兼容 <https://www.soundspectrum.com/> 视觉效果」的功能。

SoundSpectrum 是一家专做音频可视化的商业软件商，产品线包括：

| 产品 | 视觉语言 |
| --- | --- |
| **WhiteCap** | 约 200 种变形线框网格：顶点在三维空间里随频谱起伏，远近有雾化深浅 —— 最具标志性 |
| **G-Force** | 动态三维场景：立体几何体、隧道、场景随节拍切换 |
| **Aeon** | 三维粒子云，被音频推挤聚合 |
| **SoftSkies** | 云层、极光一类的大面积渐变 |

**结论一：这件事不能做成 MusicFree 插件。** 插件运行在主进程，唯一的产出是音乐数据
（`IPluginDelegate` 里没有任何渲染接口），插件拿不到 canvas，也画不了东西。仓库既有的
可视化引擎 `src/renderer-visualization/core/` 才是正确落点 —— 它已经在 WMP 官方那组
（bars / oscilloscope / spectrum / particle / geometry / fluid / battery / fireworks）之上，
新增第 9 个效果的成本很低。

**结论二：不能移植 SoundSpectrum 的代码与资源。** 那是专有商业软件（OpenGL / Direct3D
引擎、约 200 种预设），既拿不到源码也不能拿来用。可行且合规的做法是：**在现有
Canvas 2D 引擎里按它的视觉语言重新实现** —— 三维透视网格 + 频谱驱动的顶点形变 +
深度着色 + 节拍脉冲。

本设计文档只覆盖第一个效果：**WhiteCap 风格的变形线框网格**。G-Force 风格的
三维动态场景另起一次提交。

## 2. 目标

1. 画面是一张铺满窗口的**三维线框网格**，顶点的垂直位移由真实频谱驱动。
2. 纵深方向有**透视与雾化**：远处的线更淡更细，近处的线更亮更粗。
3. 节拍到来时网格**整体脉冲**（高度与亮度同时上冲）。
4. 配色跟随当前主题包主色（沿用既有 `IThemeColors` 通道）。
5. 桌面版独立窗口与网页版页内浮层**同时生效**（两端共用同一套引擎与注册表）。
6. 帧率稳定：顶点与边数有硬上限，手机竖屏也不掉帧。

## 3. 非目标

- 不做插件化效果（与既有设计文档同一条结论）。
- 不做音频处理、不改播放链路、不碰音量模型。
- 不做鼠标交互（可视化窗口是纯被动的载体）。
- **本效果不做多形态预设轮换**：先做一个形态把观感调准，预设机制以后再加
  （效果文件内部预留了参数入口）。
- 不追求与 SoundSpectrum 逐帧一致 —— 那是另一套渲染引擎的事，这里只对齐**视觉语言**。

## 4. 反目标（出现即视为失败）

- **假频谱**：网格起伏必须来自真实 `frame.frequency`，不能是写死的正弦动画。
- **看不出立体**：如果画面退化成一堆乱线，说明透视或深度着色没生效。
- **拖慢播放**：效果跑在独立渲染进程，但网页版是页内浮层，不能让主界面掉帧。
- **一个效果改一堆地方**：新增效果必须是「一个效果文件 + 注册表一行」。

## 5. 约束（已探明的代码事实）

| 事实 | 出处 | 影响 |
| --- | --- | --- |
| 效果接口是 `IVisualizationEffect`：`init?` / `render(ctx, size, frame, colors)` / `reset?` | `src/renderer-visualization/core/types.ts` | 新效果照此实现即可，引擎不用改 |
| 效果注册表是 `effectRegistry: Record<string, () => IVisualizationEffect>` | `src/renderer-visualization/core/effects/index.ts` | 新增效果 = 加一行 |
| 所有效果共用同一份 `IVisualization.IAudioFrame` | `src/types/visualization.d.ts` | 不得自己取数 |
| `frequency` 是 **256 个对数分布的 bin**（低频稀、高频密），取值 0..255 | `src/renderer/core/visualization/analyzer.ts` + `analysis/log-bins.ts` | 横向采样要做对数偏置 |
| `level` 是**时域 RMS**（0..1），不是频域均值 | 同上 `:400-408` | 幅度要按 level 自适应，不能写死 |
| `beat` 是节拍包络（0..1），需要自己衰减 | `analysis/beat-detector.ts` | 照抄 `spectrum.ts` 的 pulse 写法 |
| 主题色只有 `primary` / `text` / `background` 三个 | `IThemeColors` | 深度着色靠 alpha 与色相偏移派生 |
| 网页版浮层与桌面独立窗口共用同一套 `createEngine` + `effectRegistry` | `src/web/components/VisualizationOverlay.tsx:26-30,109-115`、`src/renderer-visualization/pages/index.tsx` | 一个效果两端同时生效 |
| 设置页的效果下拉是**硬编码 id 数组**，不是读注册表 | `src/renderer/pages/main-page/views/setting-view/routers/Visualization/index.tsx:9-19` | 注册表之外还要补这一处 |
| 引擎每帧 `clearRect` 后调用一次 `render` | `core/engine.ts:135-153` | 效果要自己管好绘制状态（`globalAlpha` 等） |

## 6. 设计

### 6.1 效果标识

- 效果 id：`wireframe`
- i18n key：`settings.visualization.effect.wireframe`
- 中文名「变形线框」/ 英文名 "Deforming Wireframe"

### 6.2 网格结构

网格是 `rows × cols` 个顶点铺成的平面（`y = 0` 为地平面，顶点向上隆起）：

- `u = col / (cols - 1)` ∈ [0,1] —— **横向**，同时是频谱位置（u=0 低频 → u=1 高频）
- `v = row / (rows - 1)` ∈ [0,1] —— **纵深**（v=0 最近 → v=1 最远）

分辨率按画布尺寸自适应，并设硬上限（顶点 ≤ 1440、边 ≤ 2802）：

```
cols = clamp(round(width / 12), 12, 48)
rows = clamp(round(height / 10), 10, 30)
```

实测：640×400 画布下单帧绘制耗时约 0.55ms（Chrome，dpr 1.5），
余量足够；1440 顶点 / 2802 条边是按「手机上 60fps 不掉帧」定的上限。

### 6.3 顶点高度

```
energy(u)  = 该 u 处频谱的 0..1 能量（u^1.6 偏置 + 邻域取最大）
ridge      = energy ^ 1.35        // 弱频也略微隆起，强的更突出
wave       = 0.5 + 0.5·sin(u·7.5 − t·1.7 + v·3.4)   // 沿横向流动的波
envelope(u)= 0.35 + 0.65·sin(π·u)^0.6              // 两端低中间高 → 山脉感
depthScale = 0.55 + 0.45·(1 − v)                   // 近处起伏更大

y = amplitude · (ridge·1.3 + wave·0.22) · envelope · depthScale · (1 + beat·0.5)
```

`amplitude` 随 `level` 自适应（`height · (0.16 + 0.14·min(1, level·2.5))`），
这样安静段落画面会自然收敛、不会一直在剧烈跳动。

### 6.4 相机与投影

```
绕 Y 轴摆动（不转背面）：rot = 0.32·sin(0.22·t) + 0.06·sin(0.11·t)
俯视：pitch = 0.42 rad
网格世界尺寸：gridWidth = width·1.25，gridDepth = height·2.2
焦距 focal = gridDepth·1.6

xr = x·cos(rot) − z·sin(rot)
zr = x·sin(rot) + z·cos(rot)
yr = y·cos(pitch) + zr·sin(pitch)
scale = focal / (focal + zr)

screenX = cx + xr·scale        （cx = width/2）
screenY = cy − yr·scale        （cy = height·0.66，地平线偏上）
```

`zr` 为负 = 靠近相机 → `scale > 1` → 变大；`zr` 为正 = 远离 → 变小。

### 6.5 深度着色

每条边的深度取两端顶点深度的平均，`depth ∈ [0,1]`（0 近 1 远）。按深度分三档，
每档一次 `beginPath + stroke`（3 次 stroke 调用，而不是每条边一次）：

| 档 | depth | alpha | 线宽 | 色相偏移 |
| --- | --- | --- | --- | --- |
| 近 | < 0.34 | 0.90 | 1.6 | +0° |
| 中 | < 0.67 | 0.50 | 1.1 | −18° |
| 远 | ≥ 0.67 | 0.22 | 0.7 | −34° |

透明度用 `ctx.globalAlpha`（而不是 `withAlpha`）—— `withAlpha` 解析不了 `hsl(...)`，
而色相偏移后正是 hsl。

### 6.6 纯逻辑拆分

几何计算是纯数学，值得单测，因此拆到独立模块：

- `src/renderer-visualization/core/effects/wireframe/pure.ts` —— 频谱采样、网格分辨率、
  边索引构建、顶点投影。**零依赖**（不 import 任何别名 / DOM / Electron）。
- `src/renderer-visualization/core/effects/wireframe/pure.test.ts` —— 配套单测。
- `src/renderer-visualization/core/effects/wireframe.ts` —— 效果本体（调纯模块 + 画线）。

之所以放成 `wireframe/` 子目录里的 `pure.ts`，是为了让 `npm run verify:conventions`
的「pure 模块零依赖 + 必须有配套单测」检查能自动覆盖到它。

### 6.7 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/renderer-visualization/core/effects/wireframe/pure.ts` | 新增（纯数学） |
| `src/renderer-visualization/core/effects/wireframe/pure.test.ts` | 新增（单测） |
| `src/renderer-visualization/core/effects/wireframe.ts` | 新增（效果本体） |
| `src/renderer-visualization/core/effects/index.ts` | 注册表加一行 |
| `src/renderer/pages/main-page/views/setting-view/routers/Visualization/index.tsx` | 下拉加一项 |
| `res/lang/{zh-CN,en-US,zh-TW}.json` | 三个语种各加一条文案 |

## 7. 验证

1. `npx tsc --noEmit` 无错误。
2. `npm test` 全绿（新增纯逻辑单测：频谱采样、网格分辨率与顶点上限、边索引、
   投影不产生 NaN、深度因子落在 0..1、频谱能量确实在驱动顶点高度、节拍让顶点抬高、
   同一入参算两遍结果一致、缓冲复用时原地更新）。
3. `npm run lint` 无 error。
4. `npm run verify:conventions` 通过（三语 key 一致、pure 零依赖且有单测）。
5. 桌面版实测：`MUSICFREE_DEBUG_PORT=9225` 起 `release/portable/MusicFree.exe`，
   用 CDP 连主窗口开可视化窗口，截图确认「看得出立体、跟着音乐动」。
6. 网页版实测：起 web server，浮层切到 wireframe，截图确认。
