# SoundSpectrum 风格三维场景（scenery）设计文档

日期：2026-12-02
状态：待批准

## 1. 意图与背景

这是「兼容 SoundSpectrum 视觉效果」系列的**第二个**效果，第一个是
[wireframe（变形线框）](./2026-12-02-soundspectrum-wireframe-design.md)。

SoundSpectrum 的 **G-Force** 走的是另一条路：不是一张起伏的网，而是**三维动态场景** ——
一个（组）在空间里旋转的立体几何体，被音频推挤变形，周围有粒子环绕，随节拍呼吸。
它是 G-Force 最具辨识度的画面语言。

同样是「按视觉语言重新实现」：SoundSpectrum 的代码与资源是专有商业软件，
拿不到也不能用。这里用 Canvas 2D 自己实现透视投影与画家算法，做出同样的观感。

## 2. 目标

1. 画面中央是一个**旋转的三维多面体**（二十面体球），表面随频谱**径向鼓包/凹陷**。
2. 立体体是**实心**的：面向相机的面填色，背面透出棱线，形成 G-Force 常见的
   「半透明发光实体 + 棱线」质感。
3. 立体体自转速度随中频能量变化，俯仰角随节拍轻微摆动。
4. 周围有一圈**环绕粒子**，速度与半径各不相同，深度越远越暗越小。
5. 节拍时整体膨胀一下，背景辉光跟着闪。
6. 配色跟随主题主色（与 wireframe 一致，深度靠 alpha 与色相偏移）。

## 3. 非目标

- 不做多形态预设轮换（与 wireframe 保持一致，先把一个形态调准）。
- 不做真正的 WebGL / 3D 引擎 —— 透视投影 + 画家算法足够撑起这个观感，
  且能和现有 8 个效果一样跑在 Canvas 2D 上（网页版是页内浮层，性能敏感）。
- 不复用 wireframe 的网格代码：两个效果共用同一份 `IAudioFrame`，
  但各自的画面语言独立。

## 4. 约束（已探明的代码事实）

| 事实 | 影响 |
| --- | --- |
| 所有效果共用 `IVisualization.IAudioFrame`，各自取数 | 本效果只读 `frequency` / `beat` / `level` |
| 效果只有 `init?` / `render` / `reset?` 三个钩子 | 内部状态（自转角、粒子相位）放在闭包里 |
| 效果文件在 `src/renderer-visualization/core/effects/` | 新增一个文件 + 注册表一行 |
| 纯逻辑必须零依赖并配同名单测 | 几何/拓扑计算拆到 `scenery/pure.ts` |

## 5. 设计

### 5.1 效果标识

- 效果 id：`scenery`
- i18n key：`settings.visualization.effect.scenery`
- 中文名「立体场景」/ 英文 "3D scenery"

### 5.2 立体体

- **拓扑**：正二十面体细分 1 次 → 42 顶点 / 80 面（棱线由面去重得到）。
  密度再高收益不大：Canvas 2D 的填充与描边成本线性上涨。
- **形变**：每个顶点沿自身方向推出 `r = 1 + energy·0.5 + wave·0.08 + beat·0.10`，
  其中 `energy` 按顶点的**方位角**从频谱剖面里取（低频在一个方向、高频在另一个方向），
  `wave` 是随时间流动的正弦项，让静止段落也有呼吸感。
- **自转**：绕 Y 轴 `yaw += 0.25 + mid·0.9`（rad/s），俯仰 `pitch = 0.35·sin(t·0.3)`。

### 5.3 投影

标准透视：绕 Y 轴偏航 → 绕 X 轴俯仰 → `scale = focal / (focal + z)`，
`focal = 3.2`，立体体半径取画布短边的 0.28。

### 5.4 绘制顺序（画家算法）

1. 背景辉光：以画面中心为心、半径随低频呼吸的一层径向渐变。
2. 粒子场（最远 → 最近）。
3. 立体体：面按平均深度从远到近排序，逐面绘制 ——
   正面填一层半透明主色，背面不填（透出后面的棱线）。
4. 棱线：所有边按两端平均深度分档描线（近处亮而粗，远处暗而细）。

### 5.5 粒子场

- 120 个粒子，伪随机（固定种子 → 每次运行一致）分布在半径 1.7~2.6 的球壳上。
- 每个粒子有自己的绕 Y 轴角速度与初始相位 → 形成差速旋转的涡旋。
- 投影后按深度决定 alpha（0.15~0.9）与边长（1~3.2 px）。

### 5.6 纯逻辑拆分

`src/renderer-visualization/core/effects/scenery/pure.ts`（零依赖）：
`buildIcosphere` / `buildParticleField` / `deformIcosphere` / `projectScene` /
`sortedFaces`，配套 `pure.test.ts`。

### 5.7 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/renderer-visualization/core/effects/scenery/pure.ts` | 新增（纯几何） |
| `src/renderer-visualization/core/effects/scenery/pure.test.ts` | 新增（单测） |
| `src/renderer-visualization/core/effects/scenery.ts` | 新增（效果本体） |
| `src/renderer-visualization/core/effects/index.ts` | 注册表加一行 |
| `src/renderer/pages/main-page/views/setting-view/routers/Visualization/index.tsx` | 下拉加一项 |
| `res/lang/{zh-CN,en-US,zh-TW}.json` | 三个语种各加一条文案 |

## 6. 验证

1. `npx tsc --noEmit`、`npm test`、`npm run lint`、`npm run verify:conventions` 全绿。
2. 浏览器实测：网页版浮层挂真实音频，截图确认「是个立体的东西、会转、会随音乐鼓包」。
3. 桌面版：重新打包后在可视化窗口里确认一遍。
